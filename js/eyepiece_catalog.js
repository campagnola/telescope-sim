// Published specifications of eyepiece product lines. fieldStop is null where the maker
// does not publish it; other null values were not found in any source. design is the
// closest design class in EYEPIECE_PRESETS (state.js), chosen from reviews of edge correction.
export const EYEPIECE_CATALOG = [
  { line: 'SVBONY 66° (gold line)', opticalDesign: 'König-derived; 6 and 9 mm add a built-in doublet Barlow group', models: [
    { f: 6, afov: 66, fieldStop: null, eyeRelief: 16, barrel: 1.25, elements: null, design: 'Premium wide 68°' },
    { f: 9, afov: 66, fieldStop: null, eyeRelief: 16, barrel: 1.25, elements: null, design: 'Premium wide 68°' },
    { f: 15, afov: 66, fieldStop: null, eyeRelief: 16, barrel: 1.25, elements: null, design: 'Budget wide 66°' },
    { f: 20, afov: 66, fieldStop: null, eyeRelief: 16, barrel: 1.25, elements: null, design: 'Budget wide 66°' },
  ], notes: 'SVBONY F9157 series. One review measured AFOV 63.5° (6 mm), 70.5° (9 mm), 66° (15 mm), 68° (20 mm). '
    + 'It found the 9 mm sharp to the edge even at f/3.5 and the 6 mm very good in fast scopes, apart from ghosting on bright objects. '
    + 'It found edge astigmatism in the 20 mm below about f/6 and worse in the 15 mm.',
  sources: ['https://www.svbony.com/products/1-25-inch-66-degree-eyepieces', 'https://telescopicwatch.com/goldline-eyepieces/'] },

  { line: 'Celestron X-Cel LX', opticalDesign: 'Proprietary 6 elements in 4 groups', models: [
    { f: 2.3, afov: 60, fieldStop: null, eyeRelief: 16, barrel: 1.25, elements: 6, design: 'Budget wide 66°' },
    { f: 5, afov: 60, fieldStop: null, eyeRelief: 16, barrel: 1.25, elements: 6, design: 'Budget wide 66°' },
    { f: 7, afov: 60, fieldStop: 7, eyeRelief: 16, barrel: 1.25, elements: 6, design: 'Budget wide 66°' },
    { f: 9, afov: 60, fieldStop: null, eyeRelief: 16, barrel: 1.25, elements: 6, design: 'Budget wide 66°' },
    { f: 12, afov: 60, fieldStop: 13, eyeRelief: 16, barrel: 1.25, elements: 6, design: 'Budget wide 66°' },
    { f: 18, afov: 60, fieldStop: null, eyeRelief: 16, barrel: 1.25, elements: 6, design: 'Budget wide 66°' },
    { f: 25, afov: 60, fieldStop: 25, eyeRelief: 16, barrel: 1.25, elements: 6, design: 'Budget wide 66°' },
  ], notes: 'No published test of edge correction in f/4–f/5 scopes found.',
  sources: ['https://www.celestron.com/products/x-cel-lx-25-mm-eyepiece', 'https://www.celestron.com/products/x-cel-lx-12mm-eyepiece-125in',
    'https://www.celestron.com/products/x-cel-lx-7mm-eyepiece-125in', 'https://www.highpointscientific.com/celestron-x-cel-lx-9-mm-1-25-eyepiece-93423'] },

  { line: 'Sky-Watcher Super Plössl', opticalDesign: '4-element Plössl', models: [
    { f: 10, afov: 52, fieldStop: null, eyeRelief: null, barrel: 1.25, elements: 4, design: 'Plössl 50°' },
    { f: 12.5, afov: 52, fieldStop: null, eyeRelief: null, barrel: 1.25, elements: 4, design: 'Plössl 50°' },
    { f: 17, afov: 52, fieldStop: null, eyeRelief: null, barrel: 1.25, elements: 4, design: 'Plössl 50°' },
    { f: 20, afov: 52, fieldStop: null, eyeRelief: null, barrel: 1.25, elements: 4, design: 'Plössl 50°' },
    { f: 25, afov: 52, fieldStop: null, eyeRelief: null, barrel: 1.25, elements: 4, design: 'Plössl 50°' },
    { f: 32, afov: 52, fieldStop: null, eyeRelief: null, barrel: 1.25, elements: 4, design: 'Plössl 50°' },
    { f: 40, afov: 52, fieldStop: null, eyeRelief: null, barrel: 1.25, elements: 4, design: 'Plössl 50°' },
  ], notes: 'Sky-Watcher lists the 25 mm as "25/26mm".',
  sources: ['https://www.skywatcher.com/product/super-pl-10mm/'] },

  { line: 'BST StarGuider ED 60°', opticalDesign: '6 elements in 4 groups, two ED elements', models: [
    { f: 3.2, afov: 60, fieldStop: null, eyeRelief: 16, barrel: 1.25, elements: 6, design: 'Budget wide 66°' },
    { f: 5, afov: 60, fieldStop: null, eyeRelief: 16, barrel: 1.25, elements: 6, design: 'Budget wide 66°' },
    { f: 8, afov: 60, fieldStop: null, eyeRelief: 16, barrel: 1.25, elements: 6, design: 'Budget wide 66°' },
    { f: 12, afov: 60, fieldStop: null, eyeRelief: 16, barrel: 1.25, elements: 6, design: 'Budget wide 66°' },
    { f: 15, afov: 60, fieldStop: null, eyeRelief: 16, barrel: 1.25, elements: 6, design: 'Budget wide 66°' },
    { f: 18, afov: 60, fieldStop: null, eyeRelief: 16, barrel: 1.25, elements: 6, design: 'Budget wide 66°' },
    { f: 25, afov: 60, fieldStop: null, eyeRelief: 16, barrel: 1.25, elements: 6, design: 'Budget wide 66°' },
  ], notes: 'The retailer rates the line as suitable for focal ratios of f/5 or slower.',
  sources: ['https://firstlightoptics.com/bst-starguider/bst-starguider-60-8mm-ed-eyepiece.html',
    'https://firstlightoptics.com/bst-starguider/bst-starguider-60-25mm-ed-eyepiece.html',
    'https://firstlightoptics.com/bst-starguider-eyepieces/bst-starguider-60-32mm-ed-eyepiece.html'] },

  { line: 'Baader Hyperion 68°', opticalDesign: '8 elements in 5 groups, modular', models: [
    { f: 3.5, afov: 68, fieldStop: 4.2, eyeRelief: 20, barrel: 1.25, elements: 8, design: 'Budget wide 66°' },
    { f: 5, afov: 68, fieldStop: 5.9, eyeRelief: 20, barrel: 1.25, elements: 8, design: 'Budget wide 66°' },
    { f: 8, afov: 68, fieldStop: 9.5, eyeRelief: 20, barrel: 1.25, elements: 8, design: 'Budget wide 66°' },
    { f: 10, afov: 68, fieldStop: 11.9, eyeRelief: 22, barrel: 1.25, elements: 8, design: 'Budget wide 66°' },
    { f: 13, afov: 68, fieldStop: 15.4, eyeRelief: 20, barrel: 1.25, elements: 8, design: 'Budget wide 66°' },
    { f: 17, afov: 68, fieldStop: 20.3, eyeRelief: 20, barrel: 1.25, elements: 8, design: 'Budget wide 66°' },
    { f: 21, afov: 68, fieldStop: 24.9, eyeRelief: 20, barrel: 1.25, elements: 8, design: 'Budget wide 66°' },
    { f: 24, afov: 68, fieldStop: 28.5, eyeRelief: 17, barrel: 1.25, elements: 8, design: 'Budget wide 66°' },
  ], notes: 'Dual 1.25"/2" barrel. One review reports edge astigmatism below about f/6, worst in the 24 mm; '
    + 'Baader claims low astigmatism down to f/4.',
  sources: ['https://cdn.shopify.com/s/files/1/0267/1172/0013/files/hyperion_eyepieces_technical_data.pdf',
    'https://telescopicwatch.com/baader-hyperion-eyepieces-review/'] },

  { line: 'Tele Vue Delos', opticalDesign: 'Delos', models: [
    { f: 3.5, afov: 72, fieldStop: 4.4, eyeRelief: 20, barrel: 1.25, elements: null, design: 'Premium wide 68°' },
    { f: 4.5, afov: 72, fieldStop: 5.6, eyeRelief: 20, barrel: 1.25, elements: null, design: 'Premium wide 68°' },
    { f: 6, afov: 72, fieldStop: 7.6, eyeRelief: 20, barrel: 1.25, elements: null, design: 'Premium wide 68°' },
    { f: 8, afov: 72, fieldStop: 9.9, eyeRelief: 20, barrel: 1.25, elements: null, design: 'Premium wide 68°' },
    { f: 10, afov: 72, fieldStop: 12.7, eyeRelief: 20, barrel: 1.25, elements: null, design: 'Premium wide 68°' },
    { f: 12, afov: 72, fieldStop: 15, eyeRelief: 20, barrel: 1.25, elements: null, design: 'Premium wide 68°' },
    { f: 14, afov: 72, fieldStop: 17.3, eyeRelief: 20, barrel: 1.25, elements: null, design: 'Premium wide 68°' },
    { f: 17.3, afov: 72, fieldStop: 21.2, eyeRelief: 20, barrel: 1.25, elements: null, design: 'Premium wide 68°' },
    { f: 24, afov: 72, fieldStop: 29.6, eyeRelief: 22, barrel: 2, elements: null, design: 'Premium wide 68°' },
  ], notes: 'Owners report round stars to the edge in f/5 Newtonians; Tele Vue recommends a Paracorr below f/5.',
  sources: ['https://www.televue.com/engine/TV3b_page.asp?id=214', 'https://www.astronomy.com/observing/astronomy-tests-tele-vues-new-delos-eyepiece-line'] },

  { line: 'Tele Vue Nagler T6', opticalDesign: 'Nagler Type 6, 7 elements in 4 groups', models: [
    { f: 3.5, afov: 82, fieldStop: 4.8, eyeRelief: 12, barrel: 1.25, elements: 7, design: 'Premium ultra-wide 82°' },
    { f: 5, afov: 82, fieldStop: 7, eyeRelief: 12, barrel: 1.25, elements: 7, design: 'Premium ultra-wide 82°' },
    { f: 7, afov: 82, fieldStop: 9.7, eyeRelief: 12, barrel: 1.25, elements: 7, design: 'Premium ultra-wide 82°' },
    { f: 9, afov: 82, fieldStop: 12.4, eyeRelief: 12, barrel: 1.25, elements: 7, design: 'Premium ultra-wide 82°' },
    { f: 13, afov: 82, fieldStop: 17.6, eyeRelief: 12, barrel: 1.25, elements: 7, design: 'Premium ultra-wide 82°' },
  ], notes: 'Current Type 6 focal lengths only.',
  sources: ['https://www.televue.com/engine/TV3b_page.asp?id=214'] },
];
