import base64
import io
import json
from pathlib import Path
import subprocess
import sys
import unittest
import zipfile

SCRIPT=Path(__file__).with_name('convert.py')
def archive(entries):
 out=io.BytesIO()
 with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
  for name,value in entries.items():z.writestr(name,value)
 return out.getvalue()
def docx():
 return archive({'[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>','_rels/.rels':'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>','word/document.xml':'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Hola DOCX</w:t></w:r></w:p></w:body></w:document>'})
def pdf():
 content=b'BT /F1 12 Tf 72 720 Td (Hola PDF) Tj ET'
 objects=[b'<< /Type /Catalog /Pages 2 0 R >>',b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',b'<< /Length '+str(len(content)).encode()+b' >>\nstream\n'+content+b'\nendstream']
 data=b'%PDF-1.4\n';offsets=[0]
 for index,item in enumerate(objects,1):offsets.append(len(data));data+=str(index).encode()+b' 0 obj\n'+item+b'\nendobj\n'
 start=len(data);data+=b'xref\n0 6\n0000000000 65535 f \n'
 for offset in offsets[1:]:data+=f'{offset:010d} 00000 n \n'.encode()
 return data+b'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+str(start).encode()+b'\n%%EOF\n'
def formats():
 from pptx import Presentation
 from openpyxl import Workbook
 presentation=Presentation();slide=presentation.slides.add_slide(presentation.slide_layouts[1]);slide.shapes.title.text='Hola PPTX';pptx=io.BytesIO();presentation.save(pptx)
 workbook=Workbook();workbook.active.append(['Nombre','Valor']);workbook.active.append(['Hola XLSX',7]);xlsx=io.BytesIO();workbook.save(xlsx)
 return [('.txt','Texto español'.encode(),'Texto español'),('.html',b'<h1>Hola HTML</h1><script>alert(1)</script><img src="http://127.0.0.1:1/no-fetch">','# Hola HTML'),('.csv',b'Nombre,Valor\nEmil,42\n','Emil'),('.docx',docx(),'Hola DOCX'),('.pdf',pdf(),'Hola PDF'),('.pptx',pptx.getvalue(),'Hola PPTX'),('.xlsx',xlsx.getvalue(),'Hola XLSX')]
class ConvertTest(unittest.TestCase):
 def run_conversion(self,extension,data):
  r=subprocess.run([sys.executable,str(SCRIPT)],input=json.dumps({'extension':extension,'data':base64.b64encode(data).decode()}),text=True,capture_output=True,timeout=35)
  self.assertEqual(r.returncode,0,r.stderr);return json.loads(r.stdout)
 def test_real_formats(self):
  for ext,data,expected in formats():
   with self.subTest(ext=ext):
    r=self.run_conversion(ext,data);self.assertTrue(r['ok'],r);self.assertIn(expected,r['markdown']);self.assertNotIn('alert(1)',r['markdown'])
 def test_archive_guards(self):
  for ext,data in [('.zip',b'x'),('.pdf',b'not PDF'),('.docx',archive({'../secret':'x'})),('.docx',archive({'word/document.xml':'x'*(9*1024*1024)})),('.docx',archive({'[Content_Types].xml':'x','word/document.xml':'<!DOCTYPE a [<!ENTITY e SYSTEM "file:///etc/passwd">]>'})),('.docx',archive({'[Content_Types].xml':'x','word/document.xml':'x','word/_rels/document.xml.rels':'<Relationship TargetMode="External" Target="file:///etc/passwd"/>'}))]:
   with self.subTest(ext=ext):self.assertFalse(self.run_conversion(ext,data)['ok'])
if __name__=='__main__':unittest.main()
