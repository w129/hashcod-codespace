import React from 'react';
import { Accordion } from 'radix-ui';
import { ChevronDown, FileCheck2, LayoutDashboard, MessageCircle, ShieldCheck } from 'lucide-react';
import './auth-faq.css';

const questions = [
  {
    id: 'documents',
    icon: FileCheck2,
    title: '¿Dónde puedo comprobar el respaldo legal de Hashcod?',
    answer: <>Abre el menú desplegable de la plataforma, selecciona <strong>Documents</strong> (Documentos) y después <strong>Documents</strong>. Allí puedes consultar los documentos de ONAPI, Registro Mercantil y RNC, y contrastar sus datos con la entidad emisora.</>,
  },
  {
    id: 'account',
    icon: LayoutDashboard,
    title: '¿Para qué necesito una cuenta?',
    answer: <>Tu cuenta te permite entrar a tu espacio de trabajo y usar las herramientas de Hashcod Codespace. Las funciones disponibles dependen de los permisos y del plan de tu cuenta.</>,
  },
  {
    id: 'privacy',
    icon: ShieldCheck,
    title: '¿Dónde consulto cómo se usan mis datos?',
    answer: <>Revisa la <a href="/privacy" target="_blank" rel="noopener noreferrer">política de privacidad<span className="hau-sr"> (se abre en otra pestaña)</span></a> antes de crear tu cuenta. Allí puedes consultar el tratamiento de tus datos y los canales de contacto. No compartas tu contraseña ni tu firma de recuperación.</>,
  },
  {
    id: 'support',
    icon: MessageCircle,
    title: '¿Qué hago si necesito ayuda para entrar?',
    answer: <>Pulsa el botón de <strong>WhatsApp</strong> junto a Entrar o Crear cuenta para escribir a DIKTATCART. Explica qué problema aparece, sin enviar contraseñas, códigos de acceso ni tu firma de recuperación.</>,
  },
];

export default function AuthFaq() {
  return <section className="hau-faq" aria-labelledby="hau-faq-title">
    <h3 id="hau-faq-title">Antes de empezar</h3>
    <Accordion.Root type="multiple" defaultValue={['documents']} className="hau-faq-list">
      {questions.map(({ id, icon: Icon, title, answer }) => <Accordion.Item key={id} value={id} className="hau-faq-item">
        <Accordion.Header className="hau-faq-header">
          <Accordion.Trigger className="hau-faq-trigger">
            <Icon className="hau-faq-icon" size={18} strokeWidth={1.65} aria-hidden="true" focusable="false" />
            <span>{title}</span>
            <ChevronDown className="hau-faq-chevron" size={16} strokeWidth={1.65} aria-hidden="true" focusable="false" />
          </Accordion.Trigger>
        </Accordion.Header>
        <Accordion.Content className="hau-faq-content"><p>{answer}</p></Accordion.Content>
      </Accordion.Item>)}
    </Accordion.Root>
  </section>;
}
