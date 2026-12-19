import React from 'react';
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from './animate-ui/accordion-radix';
import './checkout-faq.css';

// Questions a buyer asks before paying. Every answer restates what the checkout itself already says.
const ITEMS = [
  {
    title: '¿Qué recibo al pagar Premium+?',
    content: 'Acceso al Gitbook, permiso de IA, uso de las herramientas y la primera tokenización. Premium+ funciona solo con RaaS (pago por uso): no hay cuota fija; cada herramienta tiene su precio por uso, que ves en esta página antes de usarla. Si un precio cambia, solo cuenta desde ese momento: cada uso se cobra al precio que tenía cuando lo hiciste. Jupyter MFA (en todas las cuentas) y los certificados PSOT tienen su propio precio, arriba en «Con precio propio en RaaS». Al cerrar el mes pagas solo lo que usaste.',
  },
  {
    title: '¿Cuánto pago si todavía no uso nada?',
    content: 'Nada. Activar Premium+ con RaaS cuesta US$0.00: el pedido de WhatsApp solo pide la activación. El total sube a medida que abres herramientas y lo pagas al cerrar el mes. La primera tokenización está incluida, sin cargo aparte.',
  },
  {
    title: '¿Cuánto cuesta el certificado PSOT?',
    content: 'Cada certificado PSOT emitido a tu cuenta tiene el precio que ves arriba, en «Con precio propio en RaaS», y se suma a tu total de RaaS del mes en el momento en que se emite. Es el documento que puedes usar como comprobante de tu registro en Hashcod. Lo emite Hashcod; no es una firma ni un certificado digital cualificado de una entidad autorizada por el INDOTEL.',
  },
  {
    title: '¿Cómo funciona el pago?',
    content: 'Pulsas el botón y se abre WhatsApp con tu pedido ya escrito: tu consumo del mes, herramienta por herramienta. Un asesor de Hashcod te responde con las instrucciones de pago. Al confirmar el pago (o la activación), la administración activa o renueva Premium+ en tu cuenta por 30 días.',
  },
  {
    title: '¿Es seguro? ¿Piden datos de tarjeta?',
    content: 'No pedimos datos de tarjeta. Nunca compartas contraseñas por WhatsApp. Premium+ lo activa el administrador directamente en tu cuenta; nadie te pedirá un código por otra vía.',
  },
  {
    title: '¿Para qué piden mi cédula?',
    content: 'Solo para coordinar la facturación en República Dominicana. Se incluye en el mensaje de WhatsApp únicamente si eliges ese país y no se guarda en la plataforma.',
  },
  {
    title: '¿Qué es la PSOT y tiene valor legal?',
    content: 'La Prueba Sellada de Objeto y Tiempo es un registro que Hashcod emite con la huella de tu archivo y la fecha y hora exactas, para demostrar que existía tal cual en ese momento. Es una prueba de la plataforma: no es una firma ni un certificado digital cualificado de una entidad autorizada por el INDOTEL.',
  },
  {
    title: '¿Puedo cancelar cuando quiera?',
    content: 'Sí. Con RaaS no hay cuota fija ni permanencia: si dejas de usar las herramientas, no se te cobra nada más. La confirmación del pago es directa por WhatsApp con un asesor.',
  },
  {
    title: '¿Quién está detrás de Hashcod?',
    content: 'Hashcod opera en hashcodcodespace.dev con RNC 402-0936929-3 y Registro Mercantil 3323LV-PF. Si tienes dudas antes de pagar, puedes escribirle al asesor por WhatsApp; no tienes que pagar para preguntar.',
  },
  {
    title: '¿Puedo entrar sin pagar?',
    content: 'Sí, con "Entrar Gratis" puedes explorar la presentación y el plan RaaS. Toolbook, herramientas, nube y PSOT requieren Premium+ activo en tu cuenta.',
  },
];

export default function CheckoutFaq() {
  return (
    <section className="hco-faq" aria-labelledby="hco-faq-title">
      <h2 id="hco-faq-title" className="hco-faq-title">Preguntas frecuentes</h2>
      <Accordion type="single" collapsible className="w-full">
        {ITEMS.map((item, index) => (
          <AccordionItem key={item.title} value={`item-${index + 1}`}>
            <AccordionTrigger showArrow>{item.title}</AccordionTrigger>
            <AccordionContent keepRendered={false}>{item.content}</AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
    </section>
  );
}

