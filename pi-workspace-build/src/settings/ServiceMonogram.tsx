import React from 'react';
import { IconServer } from '../components/icons';
export function ServiceMonogram({ name }) {
  const letter = (name.match(/[\p{L}\p{N}]/u) || [''])[0].toLocaleUpperCase();
  return <span className="service-monogram" aria-hidden>{letter || <IconServer size={14} />}</span>;
}
