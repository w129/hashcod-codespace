import { MODERN_LANGUAGES } from './hatch-modern-languages.js';
// Extra language tablets for the Hashcod Command code grid — real Icons8 icons (fetched via the
// Icons8 MCP tools, get_icon_png_url) and real, short, syntactically correct example code per language.
export default [
  ...MODERN_LANGUAGES,
  {
    id: 'rust',
    lang: 'rust',
    label: 'Rust',
    filename: 'main.rs',
    icon: 'https://img.icons8.com/?id=haeAxVQEIg0F&format=png&size=48',
    code: `fn main() {
    let name = "world";
    println!("Hello, {}!", name);

    let numbers = vec![1, 2, 3, 4, 5];
    let sum: i32 = numbers.iter().sum();
    println!("Sum: {}", sum);
}
`,
  },
  {
    id: 'go',
    lang: 'go',
    label: 'Go',
    filename: 'main.go',
    icon: 'https://img.icons8.com/?id=44442&format=png&size=48',
    code: `package main

import "fmt"

func add(a, b int) int {
    return a + b
}

func main() {
    result := add(2, 3)
    fmt.Printf("2 + 3 = %d\\n", result)
}
`,
  },
  {
    id: 'c',
    lang: 'c',
    label: 'C',
    filename: 'main.c',
    icon: 'https://img.icons8.com/?id=40670&format=png&size=48',
    code: `#include <stdio.h>

int square(int n) {
    return n * n;
}

int main(void) {
    for (int i = 1; i <= 5; i++) {
        printf("%d squared is %d\\n", i, square(i));
    }
    return 0;
}
`,
  },
  {
    id: 'cpp',
    lang: 'cpp',
    label: 'C++',
    filename: 'main.cpp',
    icon: 'https://img.icons8.com/?id=40669&format=png&size=48',
    code: `#include <iostream>
#include <vector>

int main() {
    std::vector<int> nums = {1, 2, 3, 4, 5};
    int total = 0;
    for (int n : nums) {
        total += n;
    }
    std::cout << "Total: " << total << std::endl;
    return 0;
}
`,
  },
  {
    id: 'csharp',
    lang: 'csharp',
    label: 'C#',
    filename: 'Program.cs',
    icon: 'https://img.icons8.com/?id=45490&format=png&size=48',
    code: `using System;
using System.Linq;

class Program {
    static void Main() {
        var numbers = new[] { 1, 2, 3, 4, 5 };
        var evens = numbers.Where(n => n % 2 == 0);
        Console.WriteLine($"Evens: {string.Join(", ", evens)}");
    }
}
`,
  },
  {
    id: 'coffee',
    lang: 'coffee',
    label: 'CoffeeScript',
    filename: 'app.coffee',
    icon: 'https://img.icons8.com/?id=123569&format=png&size=48',
    code: `square = (x) -> x * x

numbers = [1, 2, 3, 4, 5]
squares = (square n for n in numbers)

console.log "Squares: #{squares.join ', '}"
`,
  },
  {
    id: 'dart',
    lang: 'dart',
    label: 'Dart',
    filename: 'main.dart',
    icon: 'https://img.icons8.com/?id=7AFcZ2zirX6Y&format=png&size=48',
    code: `void main() {
  final numbers = [1, 2, 3, 4, 5];
  final sum = numbers.reduce((a, b) => a + b);
  print('Sum: \$sum');

  for (final n in numbers) {
    print('Square of \$n is \${n * n}');
  }
}
`,
  },
  {
    id: 'dockerfile',
    lang: 'dockerfile',
    label: 'Dockerfile',
    filename: 'Dockerfile',
    icon: 'https://img.icons8.com/?id=22813&format=png&size=48',
    code: `FROM node:20-alpine
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .
EXPOSE 3000
CMD ["node", "server.js"]
`,
  },
  {
    id: 'erlang',
    lang: 'erlang',
    label: 'Erlang',
    filename: 'hello.erl',
    icon: 'https://img.icons8.com/?id=O5Q5wsNh18Cw&format=png&size=48',
    code: `-module(hello).
-export([greet/1]).

greet(Name) ->
    io:format("Hello, ~s!~n", [Name]).

start() ->
    greet("world").
`,
  },
  {
    id: 'graphql',
    lang: 'graphql',
    label: 'GraphQL',
    filename: 'schema.graphql',
    icon: 'https://img.icons8.com/?id=zdI5E8moxhs-&format=png&size=48',
    code: `type User {
  id: ID!
  name: String!
  email: String
}

type Query {
  user(id: ID!): User
  users: [User!]!
}
`,
  },
  {
    id: 'haskell',
    lang: 'haskell',
    label: 'Haskell',
    filename: 'Main.hs',
    icon: 'https://img.icons8.com/?id=Lvn3jvfnl1XF&format=png&size=48',
    code: `module Main where

square :: Int -> Int
square x = x * x

main :: IO ()
main = do
  let numbers = [1, 2, 3, 4, 5]
  print (map square numbers)
`,
  },
  {
    id: 'json',
    lang: 'json',
    label: 'JSON',
    filename: 'config.json',
    icon: 'https://img.icons8.com/?id=114474&format=png&size=48',
    code: `{
  "name": "hashcod-codespace",
  "version": "1.0.0",
  "settings": {
    "theme": "dark",
    "autoSave": true,
    "maxFiles": 25
  },
  "tags": ["editor", "workspace"]
}
`,
  },
  {
    id: 'julia',
    lang: 'julia',
    label: 'Julia',
    filename: 'main.jl',
    icon: 'https://img.icons8.com/?id=v1yON9NhCDH8&format=png&size=48',
    code: `function square(x)
    return x^2
end

numbers = [1, 2, 3, 4, 5]
squares = square.(numbers)

println("Squares: ", squares)
`,
  },
  {
    id: 'kotlin',
    lang: 'kotlin',
    label: 'Kotlin',
    filename: 'Main.kt',
    icon: 'https://img.icons8.com/?id=ZoxjA0jZDdFZ&format=png&size=48',
    code: `fun square(x: Int): Int = x * x

fun main() {
    val numbers = listOf(1, 2, 3, 4, 5)
    val squares = numbers.map { square(it) }
    println("Squares: \$squares")
}
`,
  },
  {
    id: 'lisp',
    lang: 'lisp',
    label: 'Lisp',
    filename: 'main.lisp',
    icon: 'https://img.icons8.com/?id=122643&format=png&size=48',
    code: `(defun square (x)
  (* x x))

(defun main ()
  (let ((numbers '(1 2 3 4 5)))
    (format t "Squares: ~a~%" (mapcar #'square numbers))))

(main)
`,
  },
  {
    id: 'lua',
    lang: 'lua',
    label: 'Lua',
    filename: 'main.lua',
    icon: 'https://img.icons8.com/?id=KppI8aNv6oQe&format=png&size=48',
    code: `local function square(x)
    return x * x
end

local numbers = {1, 2, 3, 4, 5}
for _, n in ipairs(numbers) do
    print(string.format("Square of %d is %d", n, square(n)))
end
`,
  },
  {
    id: 'markdown',
    lang: 'markdown',
    label: 'Markdown',
    filename: 'README.md',
    icon: 'https://img.icons8.com/?id=21831&format=png&size=48',
    code: `# Hashcod Codespace

A workspace for code, documents and AI tools.

## Features

- Editable code tablets
- Live preview
- **Fast** and *simple*

\`\`\`bash
npm install
\`\`\`
`,
  },
  {
    id: 'matlab',
    lang: 'matlab',
    label: 'MATLAB',
    filename: 'script.m',
    icon: 'https://img.icons8.com/?id=r5Y16PcDkoWI&format=png&size=48',
    code: `function result = square(x)
    result = x .^ 2;
end

numbers = [1, 2, 3, 4, 5];
squares = square(numbers);
disp(['Squares: ', num2str(squares)]);
`,
  },
  {
    id: 'pascal',
    lang: 'pascal',
    label: 'Pascal',
    filename: 'main.pas',
    icon: 'https://img.icons8.com/?id=JAIA7odpg0ZZ&format=png&size=48',
    code: `program Main;

function Square(x: Integer): Integer;
begin
  Square := x * x;
end;

var
  i: Integer;
begin
  for i := 1 to 5 do
    WriteLn('Square of ', i, ' is ', Square(i));
end.
`,
  },
  {
    id: 'perl',
    lang: 'perl',
    label: 'Perl',
    filename: 'script.pl',
    icon: 'https://img.icons8.com/?id=55311&format=png&size=48',
    code: `use strict;
use warnings;

my @numbers = (1, 2, 3, 4, 5);
my @squares = map { $_ * $_ } @numbers;

print "Squares: @squares\\n";
`,
  },
  {
    id: 'php',
    lang: 'php',
    label: 'PHP',
    filename: 'index.php',
    icon: 'https://img.icons8.com/?id=13460&format=png&size=48',
    code: `<?php

function square(int $x): int {
    return $x * $x;
}

$numbers = [1, 2, 3, 4, 5];
$squares = array_map('square', $numbers);

echo "Squares: " . implode(', ', $squares) . "\\n";
`,
  },
  {
    id: 'powershell',
    lang: 'powershell',
    label: 'PowerShell',
    filename: 'script.ps1',
    icon: 'https://img.icons8.com/?id=59500&format=png&size=48',
    code: `function Square($x) {
    return $x * $x
}

$numbers = 1..5
$squares = $numbers | ForEach-Object { Square $_ }

Write-Output "Squares: $($squares -join ', ')"
`,
  },
  {
    id: 'r',
    lang: 'r',
    label: 'R',
    filename: 'script.R',
    icon: 'https://img.icons8.com/?id=NI2ju5Zrsxod&format=png&size=48',
    code: `square <- function(x) {
  x^2
}

numbers <- c(1, 2, 3, 4, 5)
squares <- sapply(numbers, square)

cat("Squares:", squares, "\\n")
`,
  },
  {
    id: 'ruby',
    lang: 'ruby',
    label: 'Ruby',
    filename: 'main.rb',
    icon: 'https://img.icons8.com/?id=22189&format=png&size=48',
    code: `def square(x)
  x * x
end

numbers = [1, 2, 3, 4, 5]
squares = numbers.map { |n| square(n) }

puts "Squares: #{squares.join(', ')}"
`,
  },
  {
    id: 'scala',
    lang: 'scala',
    label: 'Scala',
    filename: 'Main.scala',
    icon: 'https://img.icons8.com/?id=blmYmhls_jS7&format=png&size=48',
    code: `object Main {
  def square(x: Int): Int = x * x

  def main(args: Array[String]): Unit = {
    val numbers = List(1, 2, 3, 4, 5)
    val squares = numbers.map(square)
    println(s"Squares: \$squares")
  }
}
`,
  },
  {
    id: 'shellscript',
    lang: 'shellscript',
    label: 'Shell Script',
    filename: 'deploy.sh',
    icon: 'https://img.icons8.com/?id=9MJf0ngDwS8z&format=png&size=48',
    code: `#!/bin/bash
set -euo pipefail

echo "Building project..."
npm run build

echo "Deploying to production..."
rsync -avz dist/ user@server:/var/www/app

echo "Deploy complete."
`,
  },
  {
    id: 'solidity',
    lang: 'solidity',
    label: 'Solidity',
    filename: 'Counter.sol',
    icon: 'https://img.icons8.com/?id=at2DODSyQznb&format=png&size=48',
    code: `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.0;

contract Counter {
    uint256 public count;

    function increment() public {
        count += 1;
    }

    function reset() public {
        count = 0;
    }
}
`,
  },
  {
    id: 'sql',
    lang: 'sql',
    label: 'SQL',
    filename: 'query.sql',
    icon: 'https://img.icons8.com/?id=13406&format=png&size=48',
    code: `SELECT users.name, COUNT(orders.id) AS order_count
FROM users
LEFT JOIN orders ON orders.user_id = users.id
WHERE users.active = TRUE
GROUP BY users.name
ORDER BY order_count DESC
LIMIT 10;
`,
  },
  {
    id: 'swift',
    lang: 'swift',
    label: 'Swift',
    filename: 'main.swift',
    icon: 'https://img.icons8.com/?id=24465&format=png&size=48',
    code: `func square(_ x: Int) -> Int {
    return x * x
}

let numbers = [1, 2, 3, 4, 5]
let squares = numbers.map { square($0) }

print("Squares: \\(squares)")
`,
  },
  {
    id: 'typescript',
    lang: 'typescript',
    label: 'TypeScript',
    filename: 'index.ts',
    icon: 'https://img.icons8.com/?id=uJM6fQYqDaZK&format=png&size=48',
    code: `function square(x: number): number {
  return x * x;
}

const numbers: number[] = [1, 2, 3, 4, 5];
const squares = numbers.map(square);

console.log(\`Squares: \${squares.join(', ')}\`);
`,
  },
  {
    id: 'vb',
    lang: 'vb',
    label: 'Visual Basic',
    filename: 'Program.vb',
    icon: 'https://img.icons8.com/?id=13399&format=png&size=48',
    code: `Module Program
    Function Square(x As Integer) As Integer
        Return x * x
    End Function

    Sub Main()
        Dim numbers() As Integer = {1, 2, 3, 4, 5}
        For Each n In numbers
            Console.WriteLine($"Square of {n} is {Square(n)}")
        Next
    End Sub
End Module
`,
  },
  {
    id: 'ada',
    lang: 'ada',
    label: 'Ada',
    filename: 'main.adb',
    icon: 'https://img.icons8.com/?id=68790&format=png&size=48',
    code: `with Ada.Text_IO; use Ada.Text_IO;

procedure Main is
   function Square (X : Integer) return Integer is
   begin
      return X * X;
   end Square;
begin
   for I in 1 .. 5 loop
      Put_Line ("Square of" & Integer'Image (I) & " is" & Integer'Image (Square (I)));
   end loop;
end Main;
`,
  },
];

