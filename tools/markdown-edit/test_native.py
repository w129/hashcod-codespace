"""Portable end-to-end smoke test of installed Go, Ruby, Python and Rust engines."""
import base64
import json
import os
from pathlib import Path
import subprocess
import sys
root=Path(__file__).resolve().parent
executable=root/'bin'/('hashcod-markdown.exe' if os.name=='nt' else 'hashcod-markdown')
sys.path.insert(0,str(root/'python'))
from test_convert import formats

def call(action,**fields):
 result=subprocess.run([str(executable)],input=json.dumps({'action':action,**fields}),text=True,capture_output=True,timeout=45,env={**os.environ,'MARKDOWN_TOOLS_ROOT':str(root)})
 assert result.returncode==0,result.stderr
 return json.loads(result.stdout)

def main():
 result=call('lint',content='#Title\n')
 assert result.get('ok') and any(item['rule']=='MD018' for item in result.get('issues',[])),result
 result=call('lint-fix',content='#Title\n')
 assert result.get('ok') and '# Title' in result.get('markdown',''),result
 for extension,data,expected in formats():
  result=call('convert',filename='document'+extension,data=base64.b64encode(data).decode())
  assert result.get('ok') and expected in result.get('markdown',''),(extension,result)
 result=call('present',content='# Primera\n\nUna idea.\n\n---\n\n# Segunda\n\nOtro punto.\n')
 assert result.get('ok') and result['html'].count('class="container"')==2,result
 for content in ['--- \nfile: /etc/passwd\n---','![secret](/etc/passwd)','# x\n\n<!-- include: /etc/passwd -->','# x\n\n```sh +exec\nid\n```','# x\n\n```mermaid +render\ngraph\n```']:
  result=call('present',content=content);assert not result.get('ok') and result.get('code')=='UNSAFE_CONTENT',result
 result=call('present',content='# Primero\n\n'+('---\n\n'*200))
 assert not result.get('ok') and result.get('code')=='SIZE',result
 print('PASS: actual mdl lint/fix, all seven MarkItDown formats, two Rust Presenterm slides, unsafe-content and slide-count bounds')

if __name__=='__main__':main()
