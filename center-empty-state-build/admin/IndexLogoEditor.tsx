import React, { useEffect, useId, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogTrigger } from '../arc/dialog/dialog';
import { Button } from '../arc/button/button';
import { Checkbox } from '../animate-ui/checkbox-radix';
import { ImagePlus, UploadCloud, Trash2 } from 'lucide-react';
import IndexLogo from '../market/IndexLogo';
import '../arc/foundation.css';

function encode(bitmap, fill) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No se pudo preparar la imagen.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0,0,96,96);
  const ratio = (fill ? Math.max : Math.min)(96/bitmap.width,96/bitmap.height);
  const width = bitmap.width*ratio, height = bitmap.height*ratio;
  ctx.drawImage(bitmap,(96-width)/2,(96-height)/2,width,height);
  const logo = canvas.toDataURL('image/png');
  if (logo.length > 60000) throw new Error('No se pudo comprimir el logotipo.');
  return logo;
}

export default function IndexLogoEditor({ instrument, disabled, onChange }) {
  const [open,setOpen] = useState(false);
  const [fill,setFill] = useState(true);
  const [preview,setPreview] = useState(null);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [fileName,setFileName] = useState('');
  const bitmap = useRef(null);
  const revision = useRef(0);
  const inputId = useId();
  const checkId = useId();
  function release() {
    revision.current++;
    bitmap.current?.close();
    bitmap.current = null;
  }
  useEffect(() => () => { release(); }, []);
  function changeOpen(value) {
    release();
    setPreview(null); setError(''); setBusy(false); setFileName('');
    setFill(true); setOpen(value);
  }
  async function choose(file) {
    if (!file) return;
    release();
    const id = revision.current;
    setBusy(true); setError(''); setPreview(null); setFileName('');
    let next;
    try {
      if (!['image/png','image/jpeg','image/webp'].includes(file.type) || !file.size || file.size > 5*1024*1024) throw new Error('Selecciona PNG, JPG o WebP de hasta 5 MiB.');
      next = await createImageBitmap(file);
      if (revision.current !== id) { next.close(); return; }
      if (!next.width || !next.height || next.width > 4096 || next.height > 4096) throw new Error('La imagen debe medir como máximo 4096 × 4096.');
      const value = encode(next,fill);
      bitmap.current = next;
      next = null;
      setPreview(value); setFileName(file.name);
    } catch (e) {
      next?.close();
      if (revision.current === id) setError(e.message || 'No se pudo abrir la imagen.');
    } finally {
      if (revision.current === id) setBusy(false);
    }
  }
  function changeFill(value) {
    setFill(value === true);
    if (bitmap.current) {
      try { setPreview(encode(bitmap.current,value === true)); setError(''); }
      catch(e) { setError(e.message); setPreview(null); }
    }
  }
  return <div className="hm-logo-field">
    <div className="hm-logo-row">
      <IndexLogo instrument={instrument} size={56}/>
      <div className="hm-logo-copy"><strong>Logotipo del instrumento</strong><span>{instrument.logo ? 'Imagen personalizada' : 'Identidad automática según el símbolo'}</span></div>
      <Dialog open={open} onOpenChange={changeOpen}>
        <DialogTrigger asChild><Button type="button" variant="secondary" size="sm" disabled={disabled}><ImagePlus size={16}/> Editar</Button></DialogTrigger>
        <DialogContent title="Logotipo del índice" description="Personaliza la identidad visual que aparecerá en el Mercado." className="hm-logo-dialog">
          <div className="hm-logo-preview"><IndexLogo instrument={{...instrument,logo:preview || instrument.logo}} size={88}/><strong>{instrument.symbol || 'Nuevo índice'}</strong><span>{fileName || 'Vista previa circular'}</span></div>
          <label className="hm-logo-upload" htmlFor={inputId}><UploadCloud size={22}/><strong>Seleccionar imagen</strong><span>PNG, JPG o WebP · hasta 5 MiB</span><input id={inputId} type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={e=>choose(e.target.files?.[0])}/></label>
          <label className="hm-logo-fit"><Checkbox className="hm-logo-checkbox" id={checkId} checked={fill} disabled={busy} onCheckedChange={changeFill}/> Ajustar imagen para llenar el círculo</label>
          {error && <p className="hm-logo-error" role="alert">{error}</p>}
          <div className="hm-logo-actions">
            {instrument.logo && <Button type="button" variant="ghost" size="sm" onClick={()=>{onChange(null);changeOpen(false);}}><Trash2 size={16}/> Quitar</Button>}
            <Button type="button" variant="secondary" onClick={()=>changeOpen(false)}>Cancelar</Button>
            <Button type="button" loading={busy} disabled={!preview || busy || !!error} onClick={()=>{onChange(preview);changeOpen(false);}}>Aplicar logo</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
    <p className="hadm-note">El logotipo se guarda con el instrumento. Si no cargas uno, se muestra una identidad automática.</p>
  </div>;
}
