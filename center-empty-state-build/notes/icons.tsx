// Iconos de Notas: los dibujos de Lucide (ISC) que se eligieron en Icônes/Iconify, más el logo de Notion (Simple Icons, CC0).
// Los datos están en iconData.ts como árboles tipados (etiqueta + atributos) que genera scripts/notes-icons.py; aquí se pintan
// con React.createElement, nunca con innerHTML. Lienzo 24×24 con 2 px de margen (zona viva 20×20), trazo 1.5, remates y uniones
// redondas: el mismo sistema de keylines del resto de la plataforma (Lucide dibuja sobre esas mismas guías: círculo 20,
// cuadrado 18, rectángulos 16×20 y 20×16, radio exterior 2).
import React from 'react';
import { LUCIDE, NOTION_LOGO, type IconNode, type LucideName } from './iconData';

type P = { className?: string; title?: string };

/** `solid`: solo relleno (el logo). `filled`: trazo y además relleno (la estrella de favoritos). */
function Svg({ nodes, className, title, solid, filled }: P & { nodes: readonly IconNode[]; solid?: boolean; filled?: boolean }) {
  return (
    <svg className={`hnt-ico ${className ?? ''}`} viewBox="0 0 24 24" fill={solid || filled ? 'currentColor' : 'none'} stroke={solid ? 'none' : 'currentColor'}
      strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden={title ? undefined : true} role={title ? 'img' : undefined} focusable="false">
      {title ? <title>{title}</title> : null}
      {nodes.map(([tag, attrs], i) => React.createElement(tag, { key: i, ...attrs }))}
    </svg>
  );
}

const icon = (name: LucideName) => {
  const C = (p: P) => <Svg nodes={LUCIDE[name]} {...p} />;
  C.displayName = name;
  return C;
};

/** Logo de Notion (marca de Notion Labs, Inc.), relleno en el color del texto: se lee en blanco y negro puros y a 16 px. */
export const NotionLogo = (p: P) => <Svg nodes={NOTION_LOGO} solid {...p} />;

/** Lápiz propio de «Mis notas» (no es de Lucide): forma diagonal centrada en la zona viva 20×20 (va de 3,75 a 20,25), cuerpo
 *  de 5,5 de grueso con el extremo redondeado a radio 2 (el radio exterior del set), virola y cono separados por una línea
 *  cada uno, sin la mina: a 16 px se empastaría. Uniones y remates redondos como el resto. */
const PENCIL_MARK: readonly IconNode[] = [
  ['path', { d: 'M5.34 14.77L14.89 5.22A2 2 0 0 1 17.72 5.22L18.78 6.28A2 2 0 0 1 18.78 9.11L9.23 18.66L3.75 20.25Z' }],
  ['path', { d: 'M13.47 6.64L17.36 10.53' }],
  ['path', { d: 'M5.34 14.77L9.23 18.66' }],
];
export const PencilMarkIcon = (p: P) => <Svg nodes={PENCIL_MARK} {...p} />;

// Navegación y acciones
export const NotesIcon = icon('notebook-pen');
export const SearchIcon = icon('search');
export const GalleryIcon = icon('layout-grid');
export const ListIcon = icon('list');
export const KeyIcon = icon('key-round');
export const LockIcon = icon('lock');
export const UnlockIcon = icon('lock-open');
export const StarIcon = ({ filled, ...p }: P & { filled?: boolean }) => <Svg nodes={LUCIDE.star} filled={filled} {...p} />;
export const ClockIcon = icon('clock');
export const TrashIcon = icon('trash-2');
export const PlusIcon = icon('plus');
export const ChevronIcon = icon('chevron-right');
export const MoreIcon = icon('ellipsis');
export const GripIcon = icon('grip-vertical');
export const PageIcon = icon('file-text');
export const CloseIcon = icon('x');
export const DownloadIcon = icon('download');
export const UploadIcon = icon('upload');
export const ShieldIcon = icon('shield-check');
export const CheckIcon = icon('check');
export const CopyIcon = icon('copy');
export const DuplicateIcon = icon('copy-plus');
export const RestoreIcon = icon('rotate-ccw');
export const MenuIcon = icon('menu');
export const SidebarIcon = icon('panel-left');
export const ExpandIcon = icon('move-horizontal');
export const BoltIcon = icon('zap');
export const SparkIcon = icon('sparkle');
export const SmileIcon = icon('smile-plus');
export const ArrowUpIcon = icon('arrow-up');
export const ArrowDownIcon = icon('arrow-down');
export const TurnIcon = icon('repeat');
export const PaletteIcon = icon('palette');
export const FontIcon = icon('case-sensitive');
export const SmallTextIcon = icon('a-large-small');
export const RowAddIcon = icon('between-vertical-start');
export const ColAddIcon = icon('between-horizontal-start');
export const HeaderRowIcon = icon('rows-3');

// Bloques (menú «/» y «Convertir en»)
export const TextIcon = icon('type');
export const H1Icon = icon('heading-1');
export const H2Icon = icon('heading-2');
export const H3Icon = icon('heading-3');
export const BulletIcon = icon('list');
export const NumberIcon = icon('list-ordered');
export const TodoIcon = icon('list-todo');
export const ToggleIcon = icon('list-collapse');
export const QuoteIcon = icon('text-quote');
export const CalloutIcon = icon('message-square-text');
export const DividerIcon = icon('minus');
export const ImageIcon = icon('image');
export const VideoIcon = icon('square-play');
export const PlayIcon = icon('circle-play');
export const BookmarkIcon = icon('bookmark');
export const LinkIcon = icon('link');
export const CodeIcon = icon('code-xml');
export const EquationIcon = icon('square-sigma');
export const TableIcon = icon('table');
export const TocIcon = icon('table-of-contents');
export const BreadcrumbIcon = icon('chevrons-right');
export const PageLinkIcon = icon('file-symlink');
export const FileIcon = icon('paperclip');
export const AudioIcon = icon('audio-lines');

// Barra de formato
export const BoldIcon = icon('bold');
export const ItalicIcon = icon('italic');
export const UnderlineIcon = icon('underline');
export const StrikeIcon = icon('strikethrough');

// Selector de iconos
export const ShuffleIcon = icon('shuffle');
export const ImageUpIcon = icon('image-up');
export const CatPeopleIcon = icon('smile');
export const CatNatureIcon = icon('leaf');
export const CatFoodIcon = icon('apple');
export const CatActivityIcon = icon('bike');
export const CatTravelIcon = icon('car');
export const CatObjectsIcon = icon('lamp');
export const CatSymbolsIcon = icon('heart');
export const CatFlagsIcon = icon('flag');
