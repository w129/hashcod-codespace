//! PHP's `gzencode($data, 9)`, byte for byte: zlib's deflate at level 9 (`deflate_slow`, 32 KiB window, memLevel 9 =
//! `MAX_MEM_LEVEL` as ext/zlib passes it, default strategy) with its exact match search, lazy evaluation, block splitting and Huffman trees (deflate.c and
//! trees.c of zlib 1.2.x/1.3.x, whose output for these settings is the same), inside the gzip wrapper zlib writes (no
//! name, no time, XFL 2, OS 3) with its CRC-32 and length.
//!
//! Only inputs that never make zlib slide its window are encoded here (`None` beyond `MAX_INPUT`): every byte of such an
//! input sits in the window from the first read, which keeps this port small and exact.

const W_BITS: usize = 15;
const W_SIZE: usize = 1 << W_BITS;
const W_MASK: usize = W_SIZE - 1;
const HASH_BITS: usize = 16; // memLevel 9 + 7
const HASH_SIZE: usize = 1 << HASH_BITS;
const HASH_MASK: usize = HASH_SIZE - 1;
const HASH_SHIFT: usize = (HASH_BITS + MIN_MATCH - 1) / MIN_MATCH;
const MIN_MATCH: usize = 3;
const MAX_MATCH: usize = 258;
const MIN_LOOKAHEAD: usize = MAX_MATCH + MIN_MATCH + 1;
const MAX_DIST: usize = W_SIZE - MIN_LOOKAHEAD;
const TOO_FAR: usize = 4096;
/// Level 9: good_length, max_lazy, nice_length, max_chain.
const GOOD_MATCH: usize = 32;
const MAX_LAZY: usize = 258;
const NICE_MATCH: usize = 258;
const MAX_CHAIN: usize = 4096;
const LIT_BUFSIZE: usize = 1 << (9 + 6);
/// zlib flushes a block when its symbol buffer holds `lit_bufsize - 1` symbols.
const SYM_LIMIT: usize = LIT_BUFSIZE - 1;
/// Inputs below this never reach `strstart >= w_size + MAX_DIST`, where zlib would slide the window.
pub const MAX_INPUT: usize = W_SIZE + MAX_DIST;

const LENGTH_CODES: usize = 29;
const LITERALS: usize = 256;
const L_CODES: usize = LITERALS + 1 + LENGTH_CODES;
const D_CODES: usize = 30;
const BL_CODES: usize = 19;
const HEAP_SIZE: usize = 2 * L_CODES + 1;
const MAX_BITS: usize = 15;
const MAX_BL_BITS: usize = 7;
const END_BLOCK: usize = 256;
const REP_3_6: usize = 16;
const REPZ_3_10: usize = 17;
const REPZ_11_138: usize = 18;

const EXTRA_LBITS: [u8; LENGTH_CODES] = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const EXTRA_DBITS: [u8; D_CODES] = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const EXTRA_BLBITS: [u8; BL_CODES] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 3, 7];
const BL_ORDER: [usize; BL_CODES] = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/// trees.c's static tables (`tr_static_init`).
struct Tables {
    length_code: [u8; 256],
    dist_code: [u8; 512],
    base_length: [u16; LENGTH_CODES],
    base_dist: [u16; D_CODES],
    static_ltree_len: [u16; L_CODES + 2],
    static_ltree_code: [u16; L_CODES + 2],
    static_dtree_len: [u16; D_CODES],
    static_dtree_code: [u16; D_CODES],
}

fn bi_reverse(mut code: u32, len: usize) -> u16 {
    let mut res = 0u32;
    for _ in 0..len {
        res = (res << 1) | (code & 1);
        code >>= 1;
    }
    res as u16
}

/// `gen_codes`: codes from bit lengths (`bl_count` counts the lengths).
fn gen_codes(len: &[u16], code: &mut [u16], max_code: usize, bl_count: &[u16; MAX_BITS + 1]) {
    let mut next = [0u16; MAX_BITS + 1];
    let mut c: u32 = 0;
    for bits in 1..=MAX_BITS {
        c = (c + bl_count[bits - 1] as u32) << 1;
        next[bits] = c as u16;
    }
    for n in 0..=max_code {
        let l = len[n] as usize;
        if l == 0 {
            continue;
        }
        code[n] = bi_reverse(next[l] as u32, l);
        next[l] = next[l].wrapping_add(1);
    }
}

impl Tables {
    fn new() -> Tables {
        let mut t = Tables {
            length_code: [0; 256],
            dist_code: [0; 512],
            base_length: [0; LENGTH_CODES],
            base_dist: [0; D_CODES],
            static_ltree_len: [0; L_CODES + 2],
            static_ltree_code: [0; L_CODES + 2],
            static_dtree_len: [0; D_CODES],
            static_dtree_code: [0; D_CODES],
        };
        let mut length = 0usize;
        let mut code = 0usize;
        while code < LENGTH_CODES - 1 {
            t.base_length[code] = length as u16;
            for _ in 0..(1usize << EXTRA_LBITS[code]) {
                t.length_code[length] = code as u8;
                length += 1;
            }
            code += 1;
        }
        t.length_code[length - 1] = code as u8;
        let mut dist = 0usize;
        code = 0;
        while code < 16 {
            t.base_dist[code] = dist as u16;
            for _ in 0..(1usize << EXTRA_DBITS[code]) {
                t.dist_code[dist] = code as u8;
                dist += 1;
            }
            code += 1;
        }
        dist >>= 7;
        while code < D_CODES {
            t.base_dist[code] = (dist << 7) as u16;
            for _ in 0..(1usize << (EXTRA_DBITS[code] - 7)) {
                t.dist_code[256 + dist] = code as u8;
                dist += 1;
            }
            code += 1;
        }
        let mut bl_count = [0u16; MAX_BITS + 1];
        for n in 0..=287usize {
            let l = match n {
                0..=143 => 8,
                144..=255 => 9,
                256..=279 => 7,
                _ => 8,
            };
            t.static_ltree_len[n] = l;
            bl_count[l as usize] += 1;
        }
        let lens = t.static_ltree_len;
        gen_codes(&lens, &mut t.static_ltree_code, L_CODES + 1, &bl_count);
        for n in 0..D_CODES {
            t.static_dtree_len[n] = 5;
            t.static_dtree_code[n] = bi_reverse(n as u32, 5);
        }
        t
    }

    fn d_code(&self, dist: usize) -> usize {
        if dist < 256 { self.dist_code[dist] as usize } else { self.dist_code[256 + (dist >> 7)] as usize }
    }
}

/// One Huffman tree (`ct_data[]` with `Freq`/`Code` and `Dad`/`Len` kept apart).
struct Tree {
    freq: Vec<u32>,
    code: Vec<u16>,
    dad: Vec<u16>,
    len: Vec<u16>,
    max_code: usize,
}

impl Tree {
    fn new(size: usize) -> Tree {
        Tree { freq: vec![0; size], code: vec![0; size], dad: vec![0; size], len: vec![0; size], max_code: 0 }
    }
}

#[derive(Clone, Copy)]
enum Kind {
    Lit,
    Dist,
    Bl,
}

/// LSB-first bit output (zlib's `send_bits`/`bi_windup`; the buffering width does not change the bytes).
struct Bits {
    out: Vec<u8>,
    buf: u64,
    valid: u32,
}

impl Bits {
    fn send(&mut self, value: u32, len: u32) {
        self.buf |= (value as u64) << self.valid;
        self.valid += len;
        while self.valid >= 8 {
            self.out.push(self.buf as u8);
            self.buf >>= 8;
            self.valid -= 8;
        }
    }
    fn windup(&mut self) {
        if self.valid > 0 {
            self.out.push(self.buf as u8);
        }
        self.buf = 0;
        self.valid = 0;
    }
}

struct Deflate<'a> {
    t: Tables,
    window: Vec<u8>,
    input_len: usize,
    head: Vec<u32>,
    prev: Vec<u32>,
    ins_h: usize,
    strstart: usize,
    lookahead: usize,
    block_start: usize,
    match_start: usize,
    syms: Vec<(u16, u8)>,
    ltree: Tree,
    dtree: Tree,
    bltree: Tree,
    heap: [usize; HEAP_SIZE],
    heap_len: usize,
    heap_max: usize,
    depth: [u8; HEAP_SIZE],
    bl_count: [u16; MAX_BITS + 1],
    opt_len: u64,
    static_len: u64,
    bits: Bits,
    data: &'a [u8],
}

impl<'a> Deflate<'a> {
    fn new(data: &'a [u8]) -> Deflate<'a> {
        let mut window = vec![0u8; 2 * W_SIZE + MAX_MATCH];
        window[..data.len()].copy_from_slice(data);
        let mut d = Deflate {
            t: Tables::new(),
            window,
            input_len: data.len(),
            head: vec![0; HASH_SIZE],
            prev: vec![0; W_SIZE],
            ins_h: 0,
            strstart: 0,
            lookahead: data.len(),
            block_start: 0,
            match_start: 0,
            syms: Vec::with_capacity(SYM_LIMIT),
            ltree: Tree::new(HEAP_SIZE),
            dtree: Tree::new(2 * D_CODES + 1),
            bltree: Tree::new(2 * BL_CODES + 1),
            heap: [0; HEAP_SIZE],
            heap_len: 0,
            heap_max: 0,
            depth: [0; HEAP_SIZE],
            bl_count: [0; MAX_BITS + 1],
            opt_len: 0,
            static_len: 0,
            bits: Bits { out: Vec::new(), buf: 0, valid: 0 },
            data,
        };
        // fill_window's first read takes the whole input, then sets the hash from its first two bytes.
        if d.lookahead >= MIN_MATCH {
            d.ins_h = d.window[0] as usize;
            d.update_hash(d.window[1]);
        }
        d.init_block();
        d
    }

    fn update_hash(&mut self, c: u8) {
        self.ins_h = ((self.ins_h << HASH_SHIFT) ^ c as usize) & HASH_MASK;
    }

    /// `INSERT_STRING`: returns the previous head of the chain.
    fn insert_string(&mut self, s: usize) -> usize {
        self.update_hash(self.window[s + MIN_MATCH - 1]);
        let head = self.head[self.ins_h] as usize;
        self.prev[s & W_MASK] = head as u32;
        self.head[self.ins_h] = s as u32;
        head
    }

    fn longest_match(&mut self, mut cur_match: usize, prev_length: usize) -> usize {
        let mut chain = MAX_CHAIN;
        let scan = self.strstart;
        let mut best_len = prev_length;
        let mut nice = NICE_MATCH;
        let limit = if self.strstart > MAX_DIST { self.strstart - MAX_DIST } else { 0 };
        let w = &self.window;
        let mut scan_end1 = w[scan + best_len - 1];
        let mut scan_end = w[scan + best_len];
        if prev_length >= GOOD_MATCH {
            chain >>= 2;
        }
        if nice > self.lookahead {
            nice = self.lookahead;
        }
        loop {
            let m = cur_match;
            if !(w[m + best_len] != scan_end || w[m + best_len - 1] != scan_end1 || w[m] != w[scan] || w[m + 1] != w[scan + 1]) {
                let mut len = 2;
                while len < MAX_MATCH && w[scan + len] == w[m + len] {
                    len += 1;
                }
                if len > best_len {
                    self.match_start = cur_match;
                    best_len = len;
                    if len >= nice {
                        break;
                    }
                    scan_end1 = w[scan + best_len - 1];
                    scan_end = w[scan + best_len];
                }
            }
            cur_match = self.prev[cur_match & W_MASK] as usize;
            if cur_match <= limit {
                break;
            }
            chain -= 1;
            if chain == 0 {
                break;
            }
        }
        best_len.min(self.lookahead)
    }

    fn tally_lit(&mut self, c: u8) -> bool {
        self.syms.push((0, c));
        self.ltree.freq[c as usize] += 1;
        self.syms.len() == SYM_LIMIT
    }

    fn tally_dist(&mut self, dist: usize, len: usize) -> bool {
        self.syms.push((dist as u16, len as u8));
        let dist = dist - 1;
        self.ltree.freq[self.t.length_code[len] as usize + LITERALS + 1] += 1;
        let dc = self.t.d_code(dist);
        self.dtree.freq[dc] += 1;
        self.syms.len() == SYM_LIMIT
    }

    fn init_block(&mut self) {
        self.ltree.freq[..L_CODES].iter_mut().for_each(|f| *f = 0);
        self.dtree.freq[..D_CODES].iter_mut().for_each(|f| *f = 0);
        self.bltree.freq[..BL_CODES].iter_mut().for_each(|f| *f = 0);
        self.ltree.freq[END_BLOCK] = 1;
        self.opt_len = 0;
        self.static_len = 0;
        self.syms.clear();
    }

    fn tree(&mut self, k: Kind) -> &mut Tree {
        match k {
            Kind::Lit => &mut self.ltree,
            Kind::Dist => &mut self.dtree,
            Kind::Bl => &mut self.bltree,
        }
    }

    fn smaller(tree: &Tree, depth: &[u8; HEAP_SIZE], n: usize, m: usize) -> bool {
        tree.freq[n] < tree.freq[m] || (tree.freq[n] == tree.freq[m] && depth[n] <= depth[m])
    }

    fn pqdownheap(&mut self, k: Kind, mut node: usize) {
        let v = self.heap[node];
        let mut j = node << 1;
        while j <= self.heap_len {
            let tree = match k {
                Kind::Lit => &self.ltree,
                Kind::Dist => &self.dtree,
                Kind::Bl => &self.bltree,
            };
            if j < self.heap_len && Self::smaller(tree, &self.depth, self.heap[j + 1], self.heap[j]) {
                j += 1;
            }
            if Self::smaller(tree, &self.depth, v, self.heap[j]) {
                break;
            }
            self.heap[node] = self.heap[j];
            node = j;
            j <<= 1;
        }
        self.heap[node] = v;
    }

    fn params(k: Kind) -> (usize, usize, usize, &'static [u8]) {
        // (elems, max_length, extra base, extra bits)
        match k {
            Kind::Lit => (L_CODES, MAX_BITS, LITERALS + 1, &EXTRA_LBITS),
            Kind::Dist => (D_CODES, MAX_BITS, 0, &EXTRA_DBITS),
            Kind::Bl => (BL_CODES, MAX_BL_BITS, 0, &EXTRA_BLBITS),
        }
    }

    fn static_len_of(&self, k: Kind, n: usize) -> Option<u16> {
        match k {
            Kind::Lit => Some(self.t.static_ltree_len[n]),
            Kind::Dist => Some(self.t.static_dtree_len[n]),
            Kind::Bl => None,
        }
    }

    fn build_tree(&mut self, k: Kind) {
        let (elems, _, _, _) = Self::params(k);
        let mut max_code: isize = -1;
        self.heap_len = 0;
        self.heap_max = HEAP_SIZE;
        for n in 0..elems {
            if self.tree(k).freq[n] != 0 {
                self.heap_len += 1;
                self.heap[self.heap_len] = n;
                max_code = n as isize;
                self.depth[n] = 0;
            } else {
                self.tree(k).len[n] = 0;
            }
        }
        while self.heap_len < 2 {
            let node = if max_code < 2 {
                max_code += 1;
                max_code as usize
            } else {
                0
            };
            self.heap_len += 1;
            self.heap[self.heap_len] = node;
            self.tree(k).freq[node] = 1;
            self.depth[node] = 0;
            self.opt_len = self.opt_len.wrapping_sub(1);
            if let Some(sl) = self.static_len_of(k, node) {
                self.static_len = self.static_len.wrapping_sub(sl as u64);
            }
        }
        let max_code = max_code as usize;
        self.tree(k).max_code = max_code;
        let mut n = self.heap_len / 2;
        while n >= 1 {
            self.pqdownheap(k, n);
            n -= 1;
        }
        let mut node = elems;
        loop {
            // pqremove
            let n = self.heap[1];
            self.heap[1] = self.heap[self.heap_len];
            self.heap_len -= 1;
            self.pqdownheap(k, 1);
            let m = self.heap[1];
            self.heap_max -= 1;
            self.heap[self.heap_max] = n;
            self.heap_max -= 1;
            self.heap[self.heap_max] = m;
            let f = self.tree(k).freq[n] + self.tree(k).freq[m];
            self.tree(k).freq[node] = f;
            self.depth[node] = self.depth[n].max(self.depth[m]) + 1;
            self.tree(k).dad[n] = node as u16;
            self.tree(k).dad[m] = node as u16;
            self.heap[1] = node;
            node += 1;
            self.pqdownheap(k, 1);
            if self.heap_len < 2 {
                break;
            }
        }
        self.heap_max -= 1;
        self.heap[self.heap_max] = self.heap[1];
        self.gen_bitlen(k);
        let bl_count = self.bl_count;
        let tree = self.tree(k);
        let len = tree.len.clone();
        gen_codes(&len, &mut tree.code, max_code, &bl_count);
    }

    fn gen_bitlen(&mut self, k: Kind) {
        let (_, max_length, base, extra) = Self::params(k);
        let max_code = self.tree(k).max_code;
        self.bl_count = [0; MAX_BITS + 1];
        let root = self.heap[self.heap_max];
        self.tree(k).len[root] = 0;
        let mut overflow: i32 = 0;
        let mut h = self.heap_max + 1;
        while h < HEAP_SIZE {
            let n = self.heap[h];
            let dad = self.tree(k).dad[n] as usize;
            let mut bits = self.tree(k).len[dad] as usize + 1;
            if bits > max_length {
                bits = max_length;
                overflow += 1;
            }
            self.tree(k).len[n] = bits as u16;
            h += 1;
            if n > max_code {
                continue;
            }
            self.bl_count[bits] += 1;
            let xbits = if n >= base { extra[n - base] as u64 } else { 0 };
            let f = self.tree(k).freq[n] as u64;
            self.opt_len = self.opt_len.wrapping_add(f * (bits as u64 + xbits));
            if let Some(sl) = self.static_len_of(k, n) {
                self.static_len = self.static_len.wrapping_add(f * (sl as u64 + xbits));
            }
        }
        if overflow == 0 {
            return;
        }
        loop {
            let mut bits = max_length - 1;
            while self.bl_count[bits] == 0 {
                bits -= 1;
            }
            self.bl_count[bits] -= 1;
            self.bl_count[bits + 1] += 2;
            self.bl_count[max_length] -= 1;
            overflow -= 2;
            if overflow <= 0 {
                break;
            }
        }
        let mut h = HEAP_SIZE;
        let mut bits = max_length;
        while bits != 0 {
            let mut n = self.bl_count[bits];
            while n != 0 {
                h -= 1;
                let m = self.heap[h];
                if m > max_code {
                    continue;
                }
                let tree = self.tree(k);
                if tree.len[m] as usize != bits {
                    let delta = (bits as i64 - tree.len[m] as i64) * tree.freq[m] as i64;
                    tree.len[m] = bits as u16;
                    self.opt_len = (self.opt_len as i64 + delta) as u64;
                }
                n -= 1;
            }
            bits -= 1;
        }
    }

    fn scan_tree(&mut self, k: Kind) {
        let max_code = self.tree(k).max_code;
        let mut prevlen: i32 = -1;
        let mut nextlen = self.tree(k).len[0] as i32;
        let mut count = 0;
        let (mut max_count, mut min_count) = if nextlen == 0 { (138, 3) } else { (7, 4) };
        self.tree(k).len[max_code + 1] = 0xffff;
        for n in 0..=max_code {
            let curlen = nextlen;
            nextlen = self.tree(k).len[n + 1] as i32;
            count += 1;
            if count < max_count && curlen == nextlen {
                continue;
            } else if count < min_count {
                self.bltree.freq[curlen as usize] += count as u32;
            } else if curlen != 0 {
                if curlen != prevlen {
                    self.bltree.freq[curlen as usize] += 1;
                }
                self.bltree.freq[REP_3_6] += 1;
            } else if count <= 10 {
                self.bltree.freq[REPZ_3_10] += 1;
            } else {
                self.bltree.freq[REPZ_11_138] += 1;
            }
            count = 0;
            prevlen = curlen;
            (max_count, min_count) = if nextlen == 0 { (138, 3) } else if curlen == nextlen { (6, 3) } else { (7, 4) };
        }
    }

    fn send_code(&mut self, c: usize, k: Kind) {
        let (code, len) = match k {
            Kind::Lit => (self.ltree.code[c], self.ltree.len[c]),
            Kind::Dist => (self.dtree.code[c], self.dtree.len[c]),
            Kind::Bl => (self.bltree.code[c], self.bltree.len[c]),
        };
        self.bits.send(code as u32, len as u32);
    }

    fn send_tree(&mut self, k: Kind, max_code: usize) {
        let mut prevlen: i32 = -1;
        let mut nextlen = self.tree(k).len[0] as i32;
        let mut count: i32 = 0;
        let (mut max_count, mut min_count) = if nextlen == 0 { (138, 3) } else { (7, 4) };
        for n in 0..=max_code {
            let curlen = nextlen;
            nextlen = self.tree(k).len[n + 1] as i32;
            count += 1;
            if count < max_count && curlen == nextlen {
                continue;
            } else if count < min_count {
                while count != 0 {
                    self.send_code(curlen as usize, Kind::Bl);
                    count -= 1;
                }
            } else if curlen != 0 {
                if curlen != prevlen {
                    self.send_code(curlen as usize, Kind::Bl);
                    count -= 1;
                }
                self.send_code(REP_3_6, Kind::Bl);
                self.bits.send((count - 3) as u32, 2);
            } else if count <= 10 {
                self.send_code(REPZ_3_10, Kind::Bl);
                self.bits.send((count - 3) as u32, 3);
            } else {
                self.send_code(REPZ_11_138, Kind::Bl);
                self.bits.send((count - 11) as u32, 7);
            }
            count = 0;
            prevlen = curlen;
            (max_count, min_count) = if nextlen == 0 { (138, 3) } else if curlen == nextlen { (6, 3) } else { (7, 4) };
        }
    }

    fn build_bl_tree(&mut self) -> usize {
        self.scan_tree(Kind::Lit);
        self.scan_tree(Kind::Dist);
        self.build_tree(Kind::Bl);
        let mut max_blindex = BL_CODES - 1;
        while max_blindex >= 3 {
            if self.bltree.len[BL_ORDER[max_blindex]] != 0 {
                break;
            }
            max_blindex -= 1;
        }
        self.opt_len = self.opt_len.wrapping_add(3 * (max_blindex as u64 + 1) + 5 + 5 + 4);
        max_blindex
    }

    fn compress_block(&mut self, fixed: bool) {
        let syms = std::mem::take(&mut self.syms);
        let send = |d: &mut Self, c: usize, k: Kind| {
            if fixed {
                let (code, len) = match k {
                    Kind::Lit => (d.t.static_ltree_code[c], d.t.static_ltree_len[c]),
                    _ => (d.t.static_dtree_code[c], d.t.static_dtree_len[c]),
                };
                d.bits.send(code as u32, len as u32);
            } else {
                d.send_code(c, k);
            }
        };
        for &(dist, lc) in &syms {
            if dist == 0 {
                send(self, lc as usize, Kind::Lit);
            } else {
                let code = self.t.length_code[lc as usize] as usize;
                send(self, code + LITERALS + 1, Kind::Lit);
                let extra = EXTRA_LBITS[code];
                if extra != 0 {
                    self.bits.send(lc as u32 - self.t.base_length[code] as u32, extra as u32);
                }
                let dist = dist as usize - 1;
                let code = self.t.d_code(dist);
                send(self, code, Kind::Dist);
                let extra = EXTRA_DBITS[code];
                if extra != 0 {
                    self.bits.send((dist - self.t.base_dist[code] as usize) as u32, extra as u32);
                }
            }
        }
        send(self, END_BLOCK, Kind::Lit);
        self.syms = syms;
    }

    /// `_tr_flush_block`.
    fn flush_block(&mut self, last: bool) {
        let stored_len = self.strstart - self.block_start;
        self.build_tree(Kind::Lit);
        self.build_tree(Kind::Dist);
        let max_blindex = self.build_bl_tree();
        let mut opt_lenb = (self.opt_len.wrapping_add(3 + 7)) >> 3;
        let static_lenb = (self.static_len.wrapping_add(3 + 7)) >> 3;
        if static_lenb <= opt_lenb {
            opt_lenb = static_lenb;
        }
        if stored_len as u64 + 4 <= opt_lenb {
            self.bits.send(last as u32, 3);
            self.bits.windup();
            let start = self.block_start;
            self.bits.out.extend_from_slice(&(stored_len as u16).to_le_bytes());
            self.bits.out.extend_from_slice(&(!(stored_len as u16)).to_le_bytes());
            self.bits.out.extend_from_slice(&self.window[start..start + stored_len]);
        } else if static_lenb == opt_lenb {
            self.bits.send((1 << 1) + last as u32, 3);
            self.compress_block(true);
        } else {
            self.bits.send((2 << 1) + last as u32, 3);
            let (lcodes, dcodes, blcodes) = (self.ltree.max_code + 1, self.dtree.max_code + 1, max_blindex + 1);
            self.bits.send((lcodes - 257) as u32, 5);
            self.bits.send((dcodes - 1) as u32, 5);
            self.bits.send((blcodes - 4) as u32, 4);
            for &o in BL_ORDER.iter().take(blcodes) {
                self.bits.send(self.bltree.len[o] as u32, 3);
            }
            self.send_tree(Kind::Lit, lcodes - 1);
            self.send_tree(Kind::Dist, dcodes - 1);
            self.compress_block(false);
        }
        self.init_block();
        if last {
            self.bits.windup();
        }
        self.block_start = self.strstart;
    }

    /// `deflate_slow` with `Z_FINISH`.
    fn run(&mut self) {
        let mut prev_length;
        let mut match_length = MIN_MATCH - 1;
        let mut prev_match;
        let mut match_available = false;
        while self.lookahead != 0 {
            let mut hash_head = 0;
            if self.lookahead >= MIN_MATCH {
                hash_head = self.insert_string(self.strstart);
            }
            prev_length = match_length;
            prev_match = self.match_start;
            match_length = MIN_MATCH - 1;
            if hash_head != 0 && prev_length < MAX_LAZY && self.strstart - hash_head <= MAX_DIST {
                match_length = self.longest_match(hash_head, prev_length);
                if match_length <= 5 && match_length == MIN_MATCH && self.strstart - self.match_start > TOO_FAR {
                    match_length = MIN_MATCH - 1;
                }
            }
            if prev_length >= MIN_MATCH && match_length <= prev_length {
                let max_insert = self.strstart + self.lookahead - MIN_MATCH;
                let bflush = self.tally_dist(self.strstart - 1 - prev_match, prev_length - MIN_MATCH);
                self.lookahead -= prev_length - 1;
                let mut left = prev_length - 2;
                loop {
                    self.strstart += 1;
                    if self.strstart <= max_insert {
                        self.insert_string(self.strstart);
                    }
                    left -= 1;
                    if left == 0 {
                        break;
                    }
                }
                match_available = false;
                match_length = MIN_MATCH - 1;
                self.strstart += 1;
                if bflush {
                    self.flush_block(false);
                }
            } else if match_available {
                let c = self.window[self.strstart - 1];
                if self.tally_lit(c) {
                    self.flush_block(false);
                }
                self.strstart += 1;
                self.lookahead -= 1;
            } else {
                match_available = true;
                self.strstart += 1;
                self.lookahead -= 1;
            }
        }
        if match_available {
            let c = self.window[self.strstart - 1];
            self.tally_lit(c);
        }
        self.flush_block(true);
    }
}

/// `crc32()` (zlib's, as in the gzip trailer).
fn crc32(data: &[u8]) -> u32 {
    let mut table = [0u32; 256];
    for (i, t) in table.iter_mut().enumerate() {
        let mut c = i as u32;
        for _ in 0..8 {
            c = if c & 1 != 0 { 0xEDB8_8320 ^ (c >> 1) } else { c >> 1 };
        }
        *t = c;
    }
    let mut crc = 0xFFFF_FFFFu32;
    for &b in data {
        crc = table[((crc ^ b as u32) & 0xff) as usize] ^ (crc >> 8);
    }
    crc ^ 0xFFFF_FFFF
}

/// `gzencode($data, 9)`; `None` for an input at or beyond `MAX_INPUT` (zlib would slide its window there).
pub fn gzencode9(data: &[u8]) -> Option<Vec<u8>> {
    if data.len() >= MAX_INPUT {
        return None;
    }
    let mut out = vec![0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 2, 3];
    if data.is_empty() {
        // An empty input is one final block with fixed codes holding only END_BLOCK.
        out.extend_from_slice(&[0x03, 0x00]);
    } else {
        let mut d = Deflate::new(data);
        d.run();
        let _ = d.data;
        let _ = d.input_len;
        out.extend_from_slice(&d.bits.out);
    }
    out.extend_from_slice(&crc32(data).to_le_bytes());
    out.extend_from_slice(&(data.len() as u32).to_le_bytes());
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn php_gzencode(data: &[u8]) -> Option<Vec<u8>> {
        let dir = tempfile::tempdir().ok()?;
        let input = dir.path().join("in.bin");
        std::fs::write(&input, data).ok()?;
        let out = std::process::Command::new("php")
            .args(["-r", "echo gzencode(file_get_contents($argv[1]), 9);"])
            .arg(&input)
            .output()
            .ok()?;
        out.status.success().then_some(out.stdout)
    }

    fn lcg(seed: &mut u64) -> u64 {
        *seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        *seed >> 33
    }

    #[test]
    fn same_bytes_as_php_gzencode() {
        if std::process::Command::new("php").arg("-v").output().is_err() {
            eprintln!("php not on PATH: gzencode comparison skipped");
            return;
        }
        let mut inputs: Vec<Vec<u8>> = vec![
            Vec::new(),
            b"a".to_vec(),
            b"ab".to_vec(),
            b"abc".to_vec(),
            b"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa".to_vec(),
            vec![0u8; 1024],
            vec![0u8; 60000],
            b"hello hello hello world, hello world!\n".repeat(400),
        ];
        let mut seed = 7u64;
        for size in [10usize, 100, 1000, 5000, 20000, 40000, 65000] {
            // Random bytes (stored blocks), skewed text (dynamic trees), and words (long matches, many blocks).
            inputs.push((0..size).map(|_| lcg(&mut seed) as u8).collect());
            inputs.push((0..size).map(|_| b"eeeeetttaaoinshrdlu \n"[(lcg(&mut seed) % 21) as usize]).collect());
            let words = ["const ", "function ", "return ", "if (", ") {\n", "}\n", "hashcod", "files", " = ", "await ", ";\n", "\t"];
            let mut w = Vec::new();
            while w.len() < size {
                w.extend_from_slice(words[(lcg(&mut seed) % words.len() as u64) as usize].as_bytes());
                if lcg(&mut seed) % 7 == 0 {
                    w.push(lcg(&mut seed) as u8);
                }
            }
            w.truncate(size);
            inputs.push(w);
        }
        // The real package files.
        let repo = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        for f in ["cli/hashcod-files/bin/hashcod-files.js", "cli/hashcod-files/README.md", "router.php"] {
            if let Ok(mut b) = std::fs::read(repo.join(f)) {
                b.truncate(MAX_INPUT - 1);
                inputs.push(b);
            }
        }
        let mut compared = 0;
        for (i, input) in inputs.iter().enumerate() {
            let Some(php) = php_gzencode(input) else { continue };
            compared += 1;
            assert_eq!(gzencode9(input).as_deref(), Some(php.as_slice()), "input #{i} ({} bytes)", input.len());
        }
        assert_eq!(compared, inputs.len(), "every input compared with PHP");
        assert!(gzencode9(&vec![0u8; MAX_INPUT]).is_none());
    }
}
