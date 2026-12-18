/// <reference types="vite/client" />
import bodiceSource from '../../../examples/apparel/tailored-bodice-block.lunar?raw';
import shortSleeveSource from '../../../examples/apparel/tailored-short-sleeve-top.lunar?raw';
import mensWorkShirtSource from '../../../examples/apparel/mens-short-sleeve-work-shirt.lunar?raw';
import layeredEnsembleSource from '../../../examples/apparel/layered-shirt-vest-ensemble.lunar?raw';
import vestStudySource from '../../../examples/apparel/dis-fit-study-vest.lunar?raw';
import capeletSource from '../../../examples/apparel/draped-collar-capelet.lunar?raw';
import skirtSource from '../../../examples/apparel/a-line-skirt.lunar?raw';
import sleeveSource from '../../../examples/leather/macbook-13-sleeve.lunar?raw';
import miniSource from '../../../examples/leather/lunar-mini-satchel-220.lunar?raw';
import accordionZipSource from '../../../examples/leather/lunar-accordion-zip-bag.lunar?raw';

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
    id: 'short-sleeve-top',
    label: 'Tailored Short-Sleeve Top',
    domain: 'apparel',
    description: 'Set-in sleeves with ~10% sleeve-cap ease gathered over anatomical mannequin arms',
    source: shortSleeveSource,
  },
  {
    id: 'mens-work-shirt',
    label: "Men's Short-Sleeve Work Shirt",
    domain: 'apparel',
    description: 'Native ASTM Male M boxy workwear shirt with flat-felled seams, brass placket buttons, utility bartacks, and eased set-in sleeves',
    source: mensWorkShirtSource,
  },
  {
    id: 'layered-ensemble',
    label: 'Layered Shirt & Vest Ensemble',
    domain: 'apparel',
    description: 'Sequential multi-layer garment stacking (Layer 0 ivory poplin shirt + Layer 1 bias-bound wool-twill over-vest)',
    source: layeredEnsembleSource,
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
    label: 'Draped Circular Capelet',
    domain: 'apparel',
    description: 'Couture half-circle capelet (shape = polygon) arranged via custom Cordis ArrangementStrategy',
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
  {
    id: 'accordion-zip-bag',
    label: 'Lunar Accordion Zip Camera Bag',
    domain: 'leather',
    description: 'Accordion V-pleated side gussets, #5 brass top zipper gusset strips, twin D-ring force anchors, and 6-DOF camera payload',
    source: accordionZipSource,
  },
];
