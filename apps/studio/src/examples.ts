/// <reference types="vite/client" />
import type { EmbellishmentPlacement } from '@lunarstitch/plugin-embellishment';
import bodiceSource from '../../../examples/apparel/tailored-bodice-block.lunar?raw';
import shortSleeveSource from '../../../examples/apparel/tailored-short-sleeve-top.lunar?raw';
import mensWorkShirtSource from '../../../examples/apparel/mens-short-sleeve-work-shirt.lunar?raw';
import layeredEnsembleSource from '../../../examples/apparel/layered-shirt-vest-ensemble.lunar?raw';
import vestStudySource from '../../../examples/apparel/dis-fit-study-vest.lunar?raw';
import capeletSource from '../../../examples/apparel/draped-collar-capelet.lunar?raw';
import skirtSource from '../../../examples/apparel/a-line-skirt.lunar?raw';
import wideLegTrousersSource from '../../../examples/apparel/wide-leg-trousers.lunar?raw';
import blankStudioSource from '../../../examples/apparel/blank-studio.lunar?raw';
import shibaBandanaSource from '../../../examples/apparel/atelier-shiba-bandana.lunar?raw';
import shibaDogCoatSource from '../../../examples/apparel/atelier-shiba-dog-coat.lunar?raw';
import sleeveSource from '../../../examples/leather/macbook-13-sleeve.lunar?raw';
import miniSource from '../../../examples/leather/lunar-mini-satchel-220.lunar?raw';
import accordionZipSource from '../../../examples/leather/lunar-accordion-zip-bag.lunar?raw';

export interface StudioExample {
  id: string;
  label: string;
  domain: 'apparel' | 'pets' | 'leather';
  description: string;
  highlights: string[];
  craftNote: string;
  source: string;
  defaultOrnaments?: EmbellishmentPlacement[];
}

export const STUDIO_EXAMPLES: StudioExample[] = [
  {
    id: 'bodice',
    label: 'Tailored Linen Bodice Block',
    domain: 'apparel',
    description:
      'Classic two-piece sleeveless sloper drafted in medium slub linen with twin front and back waist darts for clean bust and torso contouring.',
    highlights: [
      'Front & back waist darts for tailored shaping',
      'Turned hem topstitch finish around neckline, armholes & hem',
      'Great starting block for material blocking and ease exploration',
    ],
    craftNote: 'Click either piece in 2D to drag hem length, chest width, or neckline depth directly.',
    source: bodiceSource,
  },
  {
    id: 'short-sleeve-top',
    label: 'Tailored Short-Sleeve Top',
    domain: 'apparel',
    description:
      'Four-piece slate chambray top with eased bell-curve set-in sleeves, pre-styled with a sculpted ivory camellia rosette on the chest.',
    highlights: [
      'Eased set-in short sleeves fitted over sculpted half-arms',
      'Pre-styled Ivory Sculpted Rosette (customizable petals, tiers & bloom)',
      'Matching 2D EMBELLISH registration marks & printable .STL export',
    ],
    craftNote:
      'Open Details to adjust rosette petals, size, finish, or click Pin on 3D / Upload .STL to add your own ornaments.',
    source: shortSleeveSource,
    defaultOrnaments: [
      {
        id: 'orn_default_rosette',
        name: 'Sculpted Rosette Flower',
        kind: 'builtin',
        presetId: 'sculpted_rosette',
        presetParams: {
          petals: 8,
          layers: 3,
          bloom: 0.78,
        },
        panel: 'front_bodice',
        localXMm: 316,
        localYMm: 336,
        sizeMm: 48,
        rotationDeg: -8,
        liftMm: 0.5,
        finish: 'fabric_matte',
        colorHex: '#f0e4d6',
        massGrams: 6,
        mountKind: 'sew',
      },
    ],
  },
  {
    id: 'mens-work-shirt',
    label: "Men's Short-Sleeve Work Shirt",
    domain: 'apparel',
    description:
      'Boxy menswear utility shirt drafted for Male M with a real overlapping left-over-right front button placket, five functional antique-brass buttons, and relaxed set-in sleeves.',
    highlights: [
      'Split front panels with 16mm overlapping button placket',
      '5 interactive buttons — toggle Open/Closed to watch the placket relax',
      'Flat-felled workwear seams & reinforced utility bartacks',
    ],
    craftNote: 'Try clicking Buttons: Closed in the 3D bar to unbutton and drape the open front.',
    source: mensWorkShirtSource,
  },
  {
    id: 'layered-ensemble',
    label: 'Layered Shirt & Vest Ensemble',
    domain: 'apparel',
    description:
      'Two-garment layered outfit pairing an inner ivory cotton-poplin tunic shirt underneath a cropped, bias-bound forest twill over-vest.',
    highlights: [
      'Two independent garment layers stacked cleanly in 3D',
      'Deep scoop-neck over-vest revealing the shirt collar & hem',
      'Separate Shirt & Vest fabrics for instant layered color studies',
    ],
    craftNote: 'Switch between Ivory Poplin and Forest Twill in the Material tab to style each layer.',
    source: layeredEnsembleSource,
  },
  {
    id: 'dis-vest',
    label: 'Tailored Studio Waistcoat',
    domain: 'apparel',
    description:
      'Close-fitting tailored studio waistcoat intentionally drafted tight (-24mm bust / -16mm waist ease) so you can inspect fit tension hotspots and test ease refinements.',
    highlights: [
      'Tight tailored block designed for fit-tension diagnosis',
      'Switch to Fit Map to inspect chest & waist strain hotspots',
      'Drag side seams outward in 2D or ask Co-Designer to refine fit',
    ],
    craftNote: 'Great benchmark piece for comparing tight vs. relaxed silhouette drape.',
    source: vestStudySource,
  },
  {
    id: 'capelet',
    label: 'Draped Circular Capelet',
    domain: 'apparel',
    description:
      'Couture two-piece half-circle shoulder capelet in fluid silk crepe with baby rolled hems and French shoulder seams that fall into soft radial waves.',
    highlights: [
      'True half-annulus circular pattern geometry',
      'Baby rolled hem finish & French shoulder seams',
      'Fluid silk crepe drape reacting naturally to shoulder curvature',
    ],
    craftNote: 'Press ▶ Drape or Settle to watch the circular fullness cascade into soft shoulder waves.',
    source: capeletSource,
  },
  {
    id: 'skirt',
    label: 'A-Line Denim Skirt',
    domain: 'apparel',
    description:
      'Structured two-panel A-line skirt in 12oz indigo twill denim with shaped waist darts, curved waistband dip, hip notches, and swept hem flare.',
    highlights: [
      '12oz indigo twill denim with crisp A-line flare',
      'Twin front waist darts & hip matching notches',
      'French side seams with contrast topstitching',
    ],
    craftNote: 'Select Skirt Front in 2D and drag the hem edge to explore mini, midi, or wider flare.',
    source: skirtSource,
  },
  {
    id: 'wide-leg-trousers',
    label: 'Wide-Leg Tailored Trousers',
    domain: 'apparel',
    description:
      'Relaxed cropped colorblock patchwork wide-leg linen trousers drafted on a SHANMU Couture half-leg dress form with J-crotch leg panels, a 360° waistband, and collision-free attached hip pocket & knee patch.',
    highlights: [
      'SHANMU Couture bifurcated half-leg dress form with relaxed dropped-rise fit',
      'Seven-panel colorblock patchwork with cross-panel mirrored 2D drafting',
      'Collision-free attach_to rounded hip U-pocket & bonded knee patch',
    ],
    craftNote: 'Select any trouser leg in Draft to test ⇄ Mirror / ⇄ Split editing, or press ▶ Drape in 3D.',
    source: wideLegTrousersSource,
  },
  {
    id: 'blank',
    label: 'Blank Studio Canvas',
    domain: 'apparel',
    description:
      'Clean empty studio workspace with a SHANMU Couture half-leg parametric dress form — ideal for uploading a hand-drawn sketch or SVG to Co-Designer and generating a brand-new 2D/3D garment from scratch.',
    highlights: [
      'Empty 2D & 3D canvas ready for AI sketch-to-pattern creation',
      'SHANMU Couture half-leg dress form supporting tops, skirts, dresses & trousers',
      'Upload hand sketches (.png/.jpg) or vector files (.svg) in Co-Designer',
    ],
    craftNote: 'Attach a hand-drawn sketch or describe your design in Co-Designer to author and drape a new project.',
    source: blankStudioSource,
  },
  {
    id: 'shiba-bandana',
    label: 'Atelier Shiba Bandana',
    domain: 'pets',
    description:
      'Charming heritage pet neckerchief drafted flat as a true 152mm × 152mm terracotta cotton square, folded along its diagonal and stitched shut into a plush double-ply triangle, hung on a woven sand-cotton neck cord fastened around the Shiba Inu neck with one adjustable antique-brass clasp.',
    highlights: [
      'True 2D square pattern with diagonal fold guide that folds & stitches into a 3D double-ply triangle',
      'Clean 360° woven cotton neck cord hugging the sculpted wooden Shiba neck column',
      'Single stepless antique-brass neck clasp (Tight / Standard / Loose / Release) & Shiba medallion badge',
    ],
    craftNote:
      'Open Details to adjust the single Neck Clasp tightness or release it, or recolor the terracotta bandana and woven neck cord independently in Material.',
    source: shibaBandanaSource,
    defaultOrnaments: [
      {
        id: 'orn_default_bandana_shiba_badge',
        name: 'Shiba Inu Atelier Badge',
        kind: 'builtin',
        presetId: 'shiba_badge',
        panel: 'bandana_square',
        localXMm: 44,
        localYMm: 44,
        sizeMm: 26,
        rotationDeg: -45,
        liftMm: 0.5,
        finish: 'antique_brass',
        colorHex: '#cfa558',
        massGrams: 10,
        mountKind: 'pin',
      },
    ],
  },
  {
    id: 'shiba-dog-coat',
    label: 'Atelier Shiba Dog Coat',
    domain: 'pets',
    description:
      'Gender-neutral quadruped field-wear showcase: a tailored Barbour-style British-olive waxed-twill dog coat with full-perimeter heritage-tan double-fold contrast bias binding, trim 26mm slim-dog brisket chest strap & deep-chest girth belt fastened flush onto solid right-side coat panels via sleek 28mm antique-brass Tri-Glide sliders, dorsal cast-brass leash D-ring, and sculpted Shiba Inu medallion badge.',
    highlights: [
      'Parametric Shiba Inu studio form (unified sculpted Stockman beechwood torso, head, ears, legs & curled tail)',
      'Symmetric tailored field saddle with trim 26mm brisket chest strap & deep-chest girth belt (zero shoulder winging)',
      'Stepless 28mm antique-brass Tri-Glide sliders, dorsal leash D-ring & pre-pinned Shiba Badge',
    ],
    craftNote:
      'Open Details to adjust the Chest Clasp or Belly Clasp length continuously in Live 3D (Tight / Standard / Loose) or release them independently, and save adjusted strap lengths back to the 2D pattern.',
    source: shibaDogCoatSource,
    defaultOrnaments: [
      {
        id: 'orn_default_shiba_badge',
        name: 'Shiba Inu Atelier Badge',
        kind: 'builtin',
        presetId: 'shiba_badge',
        panel: 'coat_body',
        localXMm: 94,
        localYMm: 262,
        sizeMm: 28,
        rotationDeg: -90,
        liftMm: 0.5,
        finish: 'antique_brass',
        colorHex: '#cfa558',
        massGrams: 12,
        mountKind: 'pin',
      },
    ],
  },
  {
    id: 'sleeve',
    label: 'MacBook 13 Leather Sleeve',
    domain: 'leather',
    description:
      'Minimalist vegetable-tanned leather laptop sleeve built from two rounded rectangular panels with slanted French pricking-iron saddle stitching around a 13" payload.',
    highlights: [
      'Full-grain veg-tan leather with burnished painted edges',
      'Slanted 3.85mm saddle stitch perimeter',
      'Toggle Inner Stuffing (Dynamic / Fixed / Empty) to inspect fit',
    ],
    craftNote: 'Drag the 2D sleeve width or height handles to adapt it for tablets or 15" laptops.',
    source: sleeveSource,
  },
  {
    id: 'mini',
    label: 'Lunar Mini Satchel 220',
    domain: 'leather',
    description:
      'Compact six-panel structured crossbody satchel with a turned U-gusset body, independent flap facing, salpa stiffeners, asymmetric shoulder strap, and hidden flat magnetic clasp.',
    highlights: [
      'Hidden flat magnetic disc clasp (switchable to Brass Tuck-Lock in Details)',
      'Asymmetric shoulder strap with Hang / Rest display toggle',
      'Salpa leather-board reinforcement & weighted inner payload',
    ],
    craftNote: 'Select Flap in 2D to contrast-color the bag flap or drag its length.',
    source: miniSource,
  },
  {
    id: 'accordion-zip-bag',
    label: 'Lunar Accordion Zip Camera Bag',
    domain: 'leather',
    description:
      'Structured everyday camera bag featuring inward V-pleated accordion side gussets, a recessed #5 brass top zipper strip, antique-brass D-rings, and a weighted camera insert.',
    highlights: [
      'Inward V-pleated accordion gussets with skived supple leather',
      'Recessed #5 antique-brass top zipper track & puller',
      'Twin cast-brass D-ring anchors carrying a 520g camera payload',
    ],
    craftNote: 'Explore three separate leather weights (Body, Skived Gussets, Bridle Strap) in Material.',
    source: accordionZipSource,
  },
];
