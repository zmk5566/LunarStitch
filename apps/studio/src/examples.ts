/// <reference types="vite/client" />
import bodiceSource from '../../../examples/apparel/tailored-bodice-block.lunar?raw';
import vestStudySource from '../../../examples/apparel/dis-fit-study-vest.lunar?raw';
import capeletSource from '../../../examples/apparel/draped-collar-capelet.lunar?raw';
import skirtSource from '../../../examples/apparel/a-line-skirt.lunar?raw';
import sleeveSource from '../../../examples/leather/macbook-13-sleeve.lunar?raw';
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
    id: 'dis-vest',
    label: 'DIS Fit-Study Studio Vest',
    domain: 'apparel',
    description: 'Dedicated Cybernetic DIS Co-Design showcase (Diagnose -> Auto-Refine -> Before/After Diff -> Trace)',
    source: vestStudySource,
  },
  {
    id: 'capelet',
    label: 'Draped Collar Capelet',
    domain: 'apparel',
    description: 'Dedicated Cordis ArrangementStrategy showcase (capelet-shoulder-drape@1 + /scene/arrangement.json)',
    source: capeletSource,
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
    id: 'mini',
    label: 'Lunar Mini Satchel 220',
    domain: 'leather',
    description: 'Six-panel structured satchel with salpa stiffeners, 6-DOF dynamic payload, and hidden flat magnetic disc',
    source: miniSource,
  },
];
