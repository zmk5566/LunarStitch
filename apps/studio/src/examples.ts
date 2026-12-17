/// <reference types="vite/client" />
import bodiceSource from '../../../examples/apparel/tailored-bodice-block.lunar?raw';
import skirtSource from '../../../examples/apparel/a-line-skirt.lunar?raw';
import sleeveSource from '../../../examples/leather/macbook-13-sleeve.lunar?raw';
import toteSource from '../../../examples/leather/tapered-tote-bag.lunar?raw';
import drapeSource from '../../../examples/leather/draped-tote-bag.lunar?raw';
import courierSource from '../../../examples/leather/lunar-courier-13.lunar?raw';
import miniSource from '../../../examples/leather/lunar-mini-satchel-220.lunar?raw';

export interface StudioExample {
  id: string;
  label: string;
  domain: 'apparel' | 'leather';
  description: string;
  source: string;
}

export const STUDIO_EXAMPLES: StudioExample[] = [
  {
    id: 'bodice',
    label: 'Tailored Linen Bodice Block',
    domain: 'apparel',
    description: 'Curved bodice slopers + waist darts + notches + parametric mannequin',
    source: bodiceSource,
  },
  {
    id: 'skirt',
    label: 'A-Line Denim Skirt',
    domain: 'apparel',
    description: 'Swept hem & curved waist skirt wrapped on parametric mannequin',
    source: skirtSource,
  },
  {
    id: 'sleeve',
    label: 'MacBook 13 Leather Sleeve',
    domain: 'leather',
    description: 'Classic v1 leather sleeve compiled through plugin-leather',
    source: sleeveSource,
  },
  {
    id: 'tote',
    label: 'Tapered Leather Tote',
    domain: 'leather',
    description: 'Six-panel dual-material leather tote with paired saddle seams',
    source: toteSource,
  },
  {
    id: 'drape',
    label: 'Draped Leather Tote',
    domain: 'leather',
    description: 'Seven-panel tote with gather & staged overlay metadata',
    source: drapeSource,
  },
  {
    id: 'courier',
    label: 'Lunar Courier 13',
    domain: 'leather',
    description: 'Eleven-panel messenger with turned-inside seam intent',
    source: courierSource,
  },
  {
    id: 'mini',
    label: 'Lunar Mini Satchel 220',
    domain: 'leather',
    description: 'Six-panel unlined satchel with exact 4 mm pitch seams',
    source: miniSource,
  },
];
