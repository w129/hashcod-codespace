<?php
declare(strict_types=1);

/** Parses a small boolean subset of Python. This class never evaluates Python source. */
final class HashcodMarketRecipe {
    private const FIELDS = ['time', 'open', 'high', 'low', 'close', 'volume'];
    private const COMPARISONS = ['==', '!=', '<', '>', '<=', '>=', 'is'];
    private int $position = 0;

    private function __construct(private readonly array $tokens) {}

    public static function compile(mixed $script): array {
        if (!is_string($script)) self::reject();
        // The supported grammar has no strings, so comments may safely be removed.
        $script = preg_replace('/#[^\r\n]*/', '', str_replace("\r\n", "\n", $script));
        $script = preg_replace('/^[ \t]*\n/m', '', $script);
        $script = trim($script);
        $signature = 'def[ \t]+keep\([ \t]*time[ \t]*,[ \t]*open[ \t]*,[ \t]*high[ \t]*,[ \t]*low[ \t]*,[ \t]*close[ \t]*,[ \t]*volume[ \t]*\)[ \t]*:';
        if (preg_match('/^' . $signature . '(?:[ \t]+|\n[ \t]+)return[ \t]+([^\n]+)$/D', $script, $match) !== 1) self::reject();
        $tokens = self::tokenize($match[1]);
        $parser = new self($tokens);
        $tree = $parser->disjunction(0);
        if ($parser->peek() !== null) self::reject();
        return $tree;
    }

    private static function tokenize(string $expression): array {
        $tokens = [];
        $offset = 0;
        while ($offset < strlen($expression)) {
            if (preg_match('/\G[ \t]+/', $expression, $match, 0, $offset) === 1) {
                $offset += strlen($match[0]);
                continue;
            }
            if (preg_match('/\G(?:[A-Za-z_][A-Za-z_0-9]*|(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|==|!=|<=|>=|[<>()])/', $expression, $match, 0, $offset) !== 1) self::reject();
            $tokens[] = $match[0];
            $offset += strlen($match[0]);
            if (count($tokens) > 120) self::reject();
        }
        return $tokens;
    }

    private function peek(): ?string { return $this->tokens[$this->position] ?? null; }

    private function take(string $token): bool {
        if ($this->peek() !== $token) return false;
        $this->position++;
        return true;
    }

    private function disjunction(int $depth): array {
        $node = $this->conjunction($depth);
        while ($this->take('or')) $node = ['or', $node, $this->conjunction($depth)];
        return $node;
    }

    private function conjunction(int $depth): array {
        $node = $this->negation($depth);
        while ($this->take('and')) $node = ['and', $node, $this->negation($depth)];
        return $node;
    }

    private function negation(int $depth): array {
        if ($depth > 12) self::reject();
        if ($this->take('not')) return ['not', $this->negation($depth + 1)];
        if ($this->take('(')) {
            $node = $this->disjunction($depth + 1);
            if (!$this->take(')')) self::reject();
            return $node;
        }
        if ($this->take('True')) return ['boolean', true];
        if ($this->take('False')) return ['boolean', false];
        $left = $this->operand();
        $operator = $this->peek();
        if (!in_array($operator, self::COMPARISONS, true)) self::reject();
        $this->position++;
        if ($operator === 'is') {
            $negative = $this->take('not');
            if (!$this->take('None')) self::reject();
            return [$negative ? 'is-not-none' : 'is-none', $left];
        }
        return [$operator, $left, $this->operand()];
    }

    private function operand(): array {
        $token = $this->peek();
        if ($token === null) self::reject();
        $this->position++;
        if (in_array($token, self::FIELDS, true)) return ['field', $token];
        if (strlen($token) <= 32 && is_numeric($token) && is_finite((float)$token)) return ['number', (float)$token];
        self::reject();
    }

    public static function keeps(array $node, array $bar): bool {
        return match ($node[0]) {
            'boolean' => $node[1],
            'not' => !self::keeps($node[1], $bar),
            'and' => self::keeps($node[1], $bar) && self::keeps($node[2], $bar),
            'or' => self::keeps($node[1], $bar) || self::keeps($node[2], $bar),
            'is-none' => self::value($node[1], $bar) === null,
            'is-not-none' => self::value($node[1], $bar) !== null,
            default => self::compare($node[0], self::value($node[1], $bar), self::value($node[2], $bar)),
        };
    }

    private static function value(array $node, array $bar): ?float {
        $value = $node[0] === 'field' ? ($bar[$node[1]] ?? null) : $node[1];
        return $value === null ? null : (float)$value;
    }

    private static function compare(string $op, ?float $left, ?float $right): bool {
        if ($op === '==') return $left === $right;
        if ($op === '!=') return $left !== $right;
        if ($left === null || $right === null) return false;
        return match ($op) {
            '<' => $left < $right,
            '>' => $left > $right,
            '<=' => $left <= $right,
            '>=' => $left >= $right,
        };
    }

    private static function reject(): never {
        throw new HashcodMarketInputError('El .py debe definir keep(time, open, high, low, close, volume) y devolver una expresión booleana permitida.', 422);
    }
}
