package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// buildTypedCSharpCapsule genera una cápsula C# 12 (.NET 8) autocontenida, tipada y ejecutable
// con FileChange[], IntegritySeal, VerifyIntegrity(), WritePatch() y ApplyWithGit().
func buildTypedCSharpCapsule(rust *RustCore, c Capsule) string {
	q := func(s string) string {
		b, _ := json.Marshal(s)
		return string(b)
	}
	ident := safeIdent(c.Hash)
	safeRaw := strings.ReplaceAll(c.RawCode, `""""`, `\"\"\"\"`)

	// Extraer archivos tocados usando el parser de diffs en Rust
	var fileEntries []string
	if rust != nil && strings.TrimSpace(c.RawCode) != "" {
		if diffObj, err := rust.ParseDiff(c.RawCode); err == nil && diffObj != nil {
			if rawFiles, ok := diffObj["files"].([]any); ok {
				for _, rf := range rawFiles {
					if fm, ok := rf.(map[string]any); ok {
						newPath := strField(fm, "new_path")
						status := strField(fm, "status")
						adds := intField(fm, "additions", 0)
						dels := intField(fm, "deletions", 0)
						fileEntries = append(fileEntries, fmt.Sprintf(
							"            new FileChange(%s, %s, %d, %d)",
							q(newPath), q(status), adds, dels,
						))
					}
				}
			}
		}
	}
	filesBlock := "Array.Empty<FileChange>()"
	if len(fileEntries) > 0 {
		filesBlock = "new FileChange[]\n        {\n" + strings.Join(fileEntries, ",\n") + "\n        }"
	}

	sha := c.SHA256
	if sha == "" {
		sha = sha256Text(c.RawCode)
	}
	verLiteral := "false"
	if c.Verified {
		verLiteral = "true"
	}

	return fmt.Sprintf(`// #!ccs Commit Capsule (C# 12 / .NET 8) — %s #%d
// IPv6: %s | Hash: %s
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace CcsBotica.Capsules;

public static class Capsule_%s
{
    public sealed record FileChange(string Path, string Status, int Additions, int Deletions);

    public sealed record IntegritySeal(string Sha256, string IPv6, bool Verified);

    public sealed record GitStatusSnapshot(string Branch, string HeadSha, IReadOnlyList<string> ChangedFiles);

    public sealed record CommitData(
        int Row,
        string Repo,
        string Hash,
        string IPv6,
        string Author,
        string Subject,
        string EerType,
        IntegritySeal Seal,
        FileChange[] Files,
        string Code
    )
    {
        public bool VerifyIntegrity()
        {
            var bytes = Encoding.UTF8.GetBytes(Code ?? string.Empty);
            var actual = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
            return string.Equals(actual, Seal.Sha256, StringComparison.OrdinalIgnoreCase);
        }

        public string ExtractPatch()
        {
            var idx = (Code ?? string.Empty).IndexOf("diff --git ", StringComparison.Ordinal);
            return idx >= 0 ? Code[idx..].TrimEnd() + "\n" : (Code ?? string.Empty);
        }

        public void WritePatch(string outputPath)
            => File.WriteAllText(outputPath, ExtractPatch(), new UTF8Encoding(false));

        public string GetFileSummary()
        {
            if (Files.Length == 0) return "(Sin archivos diff)";
            return string.Join(Environment.NewLine,
                Files.Select(f => $"[{f.Status.ToUpperInvariant()}] {f.Path} (+{f.Additions} / -{f.Deletions})"));
        }

        public void ExportDirectory(string outputDir)
        {
            Directory.CreateDirectory(outputDir);
            var utf8 = new UTF8Encoding(false);
            WritePatch(Path.Combine(outputDir, "commit.patch"));
            File.WriteAllText(
                Path.Combine(outputDir, "capsule.json"),
                JsonSerializer.Serialize(this, new JsonSerializerOptions { WriteIndented = true }),
                utf8
            );
            File.WriteAllText(
                Path.Combine(outputDir, "SUMMARY.txt"),
                $"Repo: {Repo}\nHash: {Hash}\nIPv6: {IPv6}\nAuthor: {Author}\nSubject: {Subject}\n\n{GetFileSummary()}\n",
                utf8
            );
        }

        public static GitStatusSnapshot GetGitStatus(string repoDirectory)
        {
            var psi = new ProcessStartInfo("git", "status --porcelain=v2 --branch")
            {
                WorkingDirectory = repoDirectory,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false
            };
            using var proc = Process.Start(psi);
            var output = proc?.StandardOutput.ReadToEnd() ?? string.Empty;
            proc?.WaitForExit();

            var branch = "detached";
            var headSha = string.Empty;
            var changed = new List<string>();
            foreach (var rawLine in output.Split('\n', StringSplitOptions.RemoveEmptyEntries))
            {
                var line = rawLine.TrimEnd('\r');
                if (line.StartsWith("# branch.head ", StringComparison.Ordinal))
                    branch = line["# branch.head ".Length..].Trim();
                else if (line.StartsWith("# branch.oid ", StringComparison.Ordinal))
                    headSha = line["# branch.oid ".Length..].Trim();
                else if (!line.StartsWith('#'))
                    changed.Add(line);
            }
            return new GitStatusSnapshot(branch, headSha, changed);
        }

        public int ApplyWithGit(string repoDirectory, bool checkOnly = false)
        {
            var tmp = Path.Combine(Path.GetTempPath(), $"ccs_{Hash}.patch");
            WritePatch(tmp);
            try
            {
                var psi = new ProcessStartInfo("git", checkOnly ? $"apply --check \"{tmp}\"" : $"apply \"{tmp}\"")
                {
                    WorkingDirectory = repoDirectory,
                    RedirectStandardError = true,
                    UseShellExecute = false
                };
                using var proc = Process.Start(psi);
                proc?.WaitForExit();
                return proc?.ExitCode ?? -1;
            }
            finally
            {
                if (File.Exists(tmp)) File.Delete(tmp);
            }
        }
    }

    public static CommitData Create() => new(
        Row: %d,
        Repo: %s,
        Hash: %s,
        IPv6: %s,
        Author: %s,
        Subject: %s,
        EerType: %s,
        Seal: new IntegritySeal(%s, %s, %s),
        Files: %s,
        Code: """"
%s
""""
    );
}
`,
		c.Repo, c.Row, c.IPv6, c.Hash,
		ident,
		c.Row, q(c.Repo), q(c.Hash), q(c.IPv6), q(c.Author), q(c.Subject), q(c.EerType),
		q(sha), q(c.IPv6), verLiteral,
		filesBlock,
		safeRaw,
	)
}

var (
	csFieldStrRe = regexp.MustCompile(`(?m)\b(Repo|Hash|IPv6|Author|Subject|EerType):\s*"((?:\\.|[^"\\])*)"`)
	csFieldRowRe = regexp.MustCompile(`(?m)\bRow:\s*(\d+)`)
	csRawCodeRe  = regexp.MustCompile(`(?s)\bCode:\s*""""\r?\n(.*?)\r?\n""""`)
)

func parseCSharpCapsule(rust *RustCore, csText, sourceName string) (*Capsule, error) {
	if strings.TrimSpace(csText) == "" {
		return nil, fmt.Errorf("archivo C# vacío")
	}
	fields := map[string]string{}
	for _, m := range csFieldStrRe.FindAllStringSubmatch(csText, -1) {
		var unq string
		if err := json.Unmarshal([]byte(`"`+m[2]+`"`), &unq); err == nil {
			fields[m[1]] = unq
		} else {
			fields[m[1]] = m[2]
		}
	}
	rowNum := 1
	if m := csFieldRowRe.FindStringSubmatch(csText); len(m) > 1 {
		if n, err := strconv.Atoi(m[1]); err == nil {
			rowNum = n
		}
	}
	rawCode := ""
	if m := csRawCodeRe.FindStringSubmatch(csText); len(m) > 1 {
		rawCode = strings.ReplaceAll(m[1], `\"\"\"\"`, `""""`)
	} else {
		rawCode = csText
	}

	repo := fields["Repo"]
	if repo == "" {
		repo = strings.TrimSuffix(filepath.Base(sourceName), filepath.Ext(sourceName))
	}
	if repo == "" {
		repo = "csharp-import"
	}
	capHash := fields["Hash"]
	if capHash == "" {
		capHash = sha256Text(rawCode)[:12]
	}
	ipv6 := fields["IPv6"]
	if ipv6 == "" && rust != nil {
		ipv6, _ = rust.DeterministicIPv6(repo, capHash)
	}
	if ipv6 == "" {
		ipv6 = "fdcc::" + capHash[:8]
	}
	author := fields["Author"]
	if author == "" {
		author = "unknown"
	}
	subject := fields["Subject"]
	if subject == "" {
		subject = "Cápsula C# (" + repo + ")"
	}
	eerType := fields["EerType"]
	if eerType == "" {
		eerType = "csharp"
	}
	shortH := capHash
	if len(shortH) > 10 {
		shortH = shortH[:10]
	}
	c := Capsule{
		IPv6:       ipv6,
		Hash:       capHash,
		CommitHash: capHash,
		Row:        rowNum,
		Repo:       repo,
		Author:     author,
		Subject:    subject,
		EerType:    eerType,
		Filename:   fmt.Sprintf("%s_%s.coffee", repo, shortH),
		Status:     "borrador",
		Tags:       []string{eerType, "csharp"},
		RawCode:    rawCode,
		CSharp:     csText,
		Bars:       computeDiffBars(rawCode),
		SHA256:     sha256Text(rawCode),
		SourceFile: sourceName,
	}
	c.Coffeescript = buildCoffeeWrapper(c)
	return &c, nil
}

// validateCSharpCode valida estructura/sintaxis C# y, si dotnet SDK está disponible, compila en sandbox temporal.
func validateCSharpCode(csCode string) map[string]any {
	issues := []string{}
	if strings.TrimSpace(csCode) == "" {
		return map[string]any{
			"ok":      false,
			"engine":  "static-parser",
			"message": "El código C# está vacío.",
			"issues":  []string{"Sin contenido C# para validar."},
		}
	}

	// 1. Análisis estructural rápido (llaves, paréntesis, corchetes, raw strings)
	braces, parens, brackets := 0, 0, 0
	inRaw := false
	inStr := false
	inLineComment := false
	rawCount := 0
	for i := 0; i < len(csCode); i++ {
		ch := csCode[i]
		if inLineComment {
			if ch == '\n' {
				inLineComment = false
			}
			continue
		}
		if !inStr && i+4 <= len(csCode) && csCode[i:i+4] == `""""` {
			inRaw = !inRaw
			rawCount++
			i += 3
			continue
		}
		if inRaw {
			continue
		}
		if ch == '"' && (i == 0 || csCode[i-1] != '\\') {
			inStr = !inStr
			continue
		}
		if inStr {
			if ch == '\n' {
				inStr = false
			}
			continue
		}
		if ch == '/' && i+1 < len(csCode) && csCode[i+1] == '/' {
			inLineComment = true
			i++
			continue
		}
		switch ch {
		case '{':
			braces++
		case '}':
			braces--
		case '(':
			parens++
		case ')':
			parens--
		case '[':
			brackets++
		case ']':
			brackets--
		}
	}
	if inRaw {
		issues = append(issues, "Literal de cadena cruda (\"\"\"\") sin cerrar.")
	}
	if braces != 0 {
		issues = append(issues, fmt.Sprintf("Llaves { } desbalanceadas (diferencia: %d).", braces))
	}
	if parens != 0 {
		issues = append(issues, fmt.Sprintf("Paréntesis ( ) desbalanceados (diferencia: %d).", parens))
	}
	if brackets != 0 {
		issues = append(issues, fmt.Sprintf("Corchetes [ ] desbalanceados (diferencia: %d).", brackets))
	}
	if !strings.Contains(csCode, "class ") && !strings.Contains(csCode, "record ") && !strings.Contains(csCode, "struct ") {
		issues = append(issues, "No se detectó ninguna declaración de class, record o struct.")
	}

	// 2. Si dotnet SDK está instalado y el análisis estático pasó, intenta compilación real
	if len(issues) == 0 {
		if dotnetPath, err := exec.LookPath("dotnet"); err == nil && dotnetPath != "" {
			tmpDir, err := os.MkdirTemp("", "ccs_cs_check_*")
			if err == nil {
				defer os.RemoveAll(tmpDir)
				csproj := `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Library</OutputType><TargetFramework>net8.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable><LangVersion>12.0</LangVersion></PropertyGroup></Project>`
				_ = os.WriteFile(filepath.Join(tmpDir, "Check.csproj"), []byte(csproj), 0o600)
				_ = os.WriteFile(filepath.Join(tmpDir, "Capsule.cs"), []byte(csCode), 0o600)
				ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
				defer cancel()
				cmd := exec.CommandContext(ctx, dotnetPath, "build", "--nologo", "-v", "quiet")
				cmd.Dir = tmpDir
				out, bErr := cmd.CombinedOutput()
				if bErr == nil {
					return map[string]any{
						"ok":      true,
						"engine":  "dotnet-sdk",
						"message": "Compilación C# (.NET 8) verificada con 0 errores.",
						"issues":  []string{},
					}
				}
				return map[string]any{
					"ok":      false,
					"engine":  "dotnet-sdk",
					"message": "Errores de compilación C# detectados por dotnet.",
					"issues":  []string{strings.TrimSpace(string(out))},
				}
			}
		}
	}

	if len(issues) == 0 {
		return map[string]any{
			"ok":      true,
			"engine":  "static-parser",
			"message": fmt.Sprintf("Sintaxis estructural C# válida (%d bloques raw string, llaves/paréntesis balanceados).", rawCount/2),
			"issues":  []string{},
		}
	}
	return map[string]any{
		"ok":      false,
		"engine":  "static-parser",
		"message": fmt.Sprintf("Se encontraron %d problema(s) de sintaxis C#.", len(issues)),
		"issues":  issues,
	}
}
