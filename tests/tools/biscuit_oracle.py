"""Reference implementation check: the official Biscuit library (biscuit-python, a binding of biscuit-auth) mints and verifies tokens
so that supabase/functions/hashcod-shared-cloud/biscuit.ts can be tested against it.  pip install biscuit-python
  mint   <private-hex> <owner> <serial> <bytes> <expires-iso>     -> token (url-safe base64)
  verify <public-hex>  <token> <owner> <serial> <now-iso>         -> ALLOW <bytes> | DENY <reason>
  public <private-hex>                                            -> public key hex"""
import sys, base64
from biscuit_auth import BiscuitBuilder, AuthorizerBuilder, Biscuit, KeyPair, PrivateKey, PublicKey, Rule, Algorithm

def priv(h):  return PrivateKey.from_bytes(bytes.fromhex(h), Algorithm.Ed25519)
def pub(h):   return PublicKey.from_bytes(bytes.fromhex(h), Algorithm.Ed25519)

cmd = sys.argv[1]
if cmd == 'public':
    print(str(KeyPair.from_private_key(priv(sys.argv[2])).public_key).split('/')[-1])
elif cmd == 'mint':
    _, _, key, owner, serial, size, exp = sys.argv
    b = BiscuitBuilder(f'''unlock("{owner}", {serial}, {size});
check if current_owner($o), current_serial($s), unlock($o, $s, $b);
check if time($t), $t < {exp};''')
    print(base64.urlsafe_b64encode(b.build(priv(key)).to_bytes()).decode().rstrip('='))
elif cmd == 'verify':
    _, _, key, token, owner, serial, now = sys.argv
    raw = base64.urlsafe_b64decode(token + '=' * (-len(token) % 4))
    try:
        biscuit = Biscuit.from_bytes(raw, pub(key))
        a = AuthorizerBuilder(f'''current_owner("{owner}");
current_serial({serial});
time({now});
allow if unlock($o, $s, $b);''').build(biscuit)
        a.authorize()
        print('ALLOW', a.query(Rule('g($b) <- unlock($o,$s,$b)'))[0])
    except Exception as e:
        print('DENY', type(e).__name__)
elif cmd == 'attenuate':     # attenuate <public-hex> <token>  -> the same token with one more (valid) block appended
    _, _, key, token = sys.argv
    from biscuit_auth import BlockBuilder
    raw = base64.urlsafe_b64decode(token + '=' * (-len(token) % 4))
    print(base64.urlsafe_b64encode(Biscuit.from_bytes(raw, pub(key)).append(BlockBuilder('check if true;')).to_bytes()).decode().rstrip('='))
elif cmd == 'mint-extra':    # a token signed by the right key but with an additional fact: must not be accepted by the strict verifier
    _, _, key, owner, serial, size, exp = sys.argv
    b = BiscuitBuilder(f'''unlock("{owner}", {serial}, {size});
admin(true);
check if current_owner($o), current_serial($s), unlock($o, $s, $b);
check if time($t), $t < {exp};''')
    print(base64.urlsafe_b64encode(b.build(priv(key)).to_bytes()).decode().rstrip('='))
