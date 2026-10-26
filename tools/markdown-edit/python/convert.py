"""Bounded offline adapter to the original Microsoft MarkItDown converters."""
import base64
import io
import json
import os
import re
import socket
import stat
import sys
import zipfile
from pathlib import PurePosixPath

MAX_UPLOAD = 8 * 1024 * 1024
MAX_MARKDOWN = 1024 * 1024
MAX_REQUEST = 12 * 1024 * 1024
FORMATS = {'.pdf', '.docx', '.pptx', '.xlsx', '.html', '.htm', '.csv', '.txt'}

class ConversionError(Exception):
    def __init__(self, code, message):
        self.code, self.message = code, message

def reject(code, message):
    raise ConversionError(code, message)

def limits():
    for name in ('OPENBLAS_NUM_THREADS', 'OMP_NUM_THREADS', 'MKL_NUM_THREADS'):
        os.environ[name] = '1'
    try:
        import resource
        resource.setrlimit(resource.RLIMIT_CPU, (25, 25))
        resource.setrlimit(resource.RLIMIT_FSIZE, (32 * 1024 * 1024, 32 * 1024 * 1024))
        resource.setrlimit(resource.RLIMIT_NOFILE, (128, 128))
        resource.setrlimit(resource.RLIMIT_AS, (768 * 1024 * 1024, 768 * 1024 * 1024))
    except ImportError:
        pass  # Windows uses the Go parent's wall timeout and byte limits.

def block_network(*args, **kwargs):
    raise PermissionError('Network access is disabled during conversion')

def validate_office(data, extension):
    expected = {'.docx': 'word/document.xml', '.pptx': 'ppt/presentation.xml', '.xlsx': 'xl/workbook.xml'}[extension]
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            entries = archive.infolist()
            if len(entries) > 512 or sum(item.file_size for item in entries) > 32 * 1024 * 1024:
                reject('SIZE', 'El documento comprimido contiene demasiados datos.')
            names = set()
            for item in entries:
                path = PurePosixPath(item.filename)
                if item.filename in names or path.is_absolute() or '..' in path.parts or '\\' in item.filename or ':' in item.filename or stat.S_ISLNK(item.external_attr >> 16) or item.flag_bits & 1:
                    reject('FORMAT', 'El documento contiene entradas comprimidas no permitidas.')
                names.add(item.filename)
                if item.file_size > MAX_UPLOAD or (item.file_size > 1024 * 1024 and item.file_size > 200 * max(1, item.compress_size)):
                    reject('SIZE', 'El documento comprimido supera los límites de seguridad.')
                if item.filename.endswith(('.xml', '.rels')):
                    raw = archive.read(item)
                    text = raw.decode('utf-8', errors='ignore').replace('\x00', '')
                    if re.search(r'<!\s*(?:DOCTYPE|ENTITY)', text, re.I):
                        reject('FORMAT', 'No se admiten declaraciones XML externas.')
                    if item.filename.endswith('.rels') and re.search(r'TargetMode\s*=\s*[\"\']External[\"\']', text, re.I):
                        reject('FORMAT', 'El documento contiene vínculos externos. Guarda una copia sin esos vínculos.')
            if expected not in names or '[Content_Types].xml' not in names:
                reject('FORMAT', 'El contenido no coincide con el formato del documento.')
    except (zipfile.BadZipFile, RuntimeError, OSError):
        reject('FORMAT', 'El documento comprimido no es válido.')

def convert(payload):
    if not isinstance(payload, dict) or set(payload) != {'extension', 'data'}:
        reject('INVALID', 'La solicitud no es válida.')
    extension, encoded = payload['extension'], payload['data']
    if extension not in FORMATS or not isinstance(encoded, str):
        reject('FORMAT', 'Elige PDF, DOCX, PPTX, XLSX, HTML, CSV o TXT.')
    try:
        data = base64.b64decode(encoded, validate=True)
    except (ValueError, TypeError):
        reject('INVALID', 'El contenido del archivo no es válido.')
    if not data or len(data) > MAX_UPLOAD:
        reject('SIZE', 'El archivo admite entre 1 byte y 8 MiB.')
    if extension in {'.docx', '.pptx', '.xlsx'}:
        validate_office(data, extension)
    if extension == '.pdf' and not data.startswith(b'%PDF-'):
        reject('FORMAT', 'El archivo no contiene un PDF válido.')
    socket.create_connection = block_network
    socket.socket.connect = block_network
    socket.socket.connect_ex = block_network
    from markitdown import StreamInfo
    from markitdown.converters import CsvConverter, DocxConverter, HtmlConverter, PdfConverter, PlainTextConverter, PptxConverter, XlsxConverter
    converters = {'.pdf': PdfConverter, '.docx': DocxConverter, '.pptx': PptxConverter, '.xlsx': XlsxConverter, '.html': HtmlConverter, '.htm': HtmlConverter, '.csv': CsvConverter, '.txt': PlainTextConverter}
    # Direct instances bypass URL handlers, plugins, cloud clients and archive recursion.
    result = converters[extension]().convert(io.BytesIO(data), StreamInfo(extension=extension, charset='utf-8'))
    markdown = result.markdown
    if not isinstance(markdown, str) or '\x00' in markdown or len(markdown.encode('utf-8')) > MAX_MARKDOWN:
        reject('SIZE', 'El Markdown convertido supera el límite de 1 MiB.')
    if not markdown.strip():
        reject('EMPTY', 'No se encontró texto. Esta conversión no realiza OCR.')
    return {'ok': True, 'markdown': markdown}

def main():
    limits()
    try:
        raw = sys.stdin.buffer.read(MAX_REQUEST + 1)
        if len(raw) > MAX_REQUEST:
            reject('SIZE', 'La solicitud supera el tamaño permitido.')
        result = convert(json.loads(raw))
    except ConversionError as error:
        result = {'ok': False, 'code': error.code, 'error': error.message}
    except Exception:
        result = {'ok': False, 'code': 'PROCESSING', 'error': 'No se pudo convertir el documento. Comprueba su formato.'}
    sys.stdout.write(json.dumps(result, ensure_ascii=False))

if __name__ == '__main__':
    main()
