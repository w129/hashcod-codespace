// «Entrega firmada» (IntakeWindow.jsx): un documento que sube y un sello con el visto bueno, la firma Dilithium-5 que recibe al llegar.
// Dibujado aquí, lineal, en 24×24 (.claude/skills): keyline V-Rect 16×20 (x 4–20, y 2–22) para el documento; el sello es un círculo
// de r 4 en (17, 18) y el documento se corta a 1,5 de él (la misma separación que el timbre del icono PSOT). Radios: exterior 2,
// pliegue interior 1 (= 2 − 1); trazo 1,8 con uniones y puntas redondas, para pesar como el ticket relleno y WhatsApp de su fila.
export default function IntakeIcon({ size = 26, className }: { size?: number; className?: string }) {
  return <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d="M11.5 22H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8l6 6v4.5" />
    <path d="M14 2v5a1 1 0 0 0 1 1h5" />
    <path d="M10 17.5V10M7.25 12.75 10 10l2.75 2.75" />
    <circle cx="17" cy="18" r="4" />
    <path d="m15.25 18 1.25 1.25 2.25-2.5" />
  </svg>;
}
