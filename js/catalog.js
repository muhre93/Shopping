// Butikker, varegrupper og ordlister

export const STORES = [
  { key: 'netto',     name: 'Netto',          color: '#FFC800', aliases: ['netto'] },
  { key: 'rema',      name: 'Rema 1000',      color: '#1F4FA3', aliases: ['rema 1000', 'rema1000', 'rema'] },
  { key: 'lidl',      name: 'Lidl',           color: '#0B57B0', aliases: ['lidl'] },
  { key: 'fotex',     name: 'Føtex',          color: '#1B3F8B', aliases: ['føtex', 'fotex', 'foetex'] },
  { key: 'bilka',     name: 'Bilka',          color: '#00A0DC', aliases: ['bilka'] },
  { key: 'meny',      name: 'Meny',           color: '#E3262F', aliases: ['meny'] },
  { key: 'coop365',   name: '365discount',    color: '#F08A00', aliases: ['365 discount', '365discount', 'coop 365', 'coop365', '365'] },
  { key: 'superbrugsen', name: 'SuperBrugsen', color: '#D7111B', aliases: ['superbrugsen', 'super brugsen'] },
  { key: 'kvickly',   name: 'Kvickly',        color: '#B4122B', aliases: ['kvickly'] },
  { key: 'dagli',     name: "Dagli'Brugsen",  color: '#E0474F', aliases: ["dagli'brugsen", 'dagli brugsen', 'daglibrugsen', 'brugsen'] },
  { key: 'spar',      name: 'Spar',           color: '#0F8A3E', aliases: ['spar'] },
  { key: 'lovbjerg',  name: 'Løvbjerg',       color: '#2E8B57', aliases: ['løvbjerg', 'lovbjerg'] },
  { key: 'kobmand',   name: 'Min Købmand',    color: '#C8102E', aliases: ['min købmand', 'købmanden'] },
  { key: 'any',       name: 'Hvilken som helst butik', short: 'Hvor som helst', color: '#7C5CFA',
    aliases: ['en hvilken som helst butik', 'hvilken som helst butik', 'hvilken som helst', 'hvor som helst', 'alle butikker', 'et eller andet sted', 'generel'] },
];
export const STORE = Object.fromEntries(STORES.map(s => [s.key, s]));
export const storeName = k => (STORE[k] ? (STORE[k].short || STORE[k].name) : k);

// Genkend butikskæde ud fra OpenStreetMap-navn/brand
export function chainFromOsm(tags = {}) {
  const t = `${tags.brand || ''} ${tags.name || ''} ${tags.operator || ''}`.toLowerCase();
  const tests = [
    ['superbrugsen', /super\s?brugsen/], ['dagli', /dagli.?brugsen/], ['kvickly', /kvickly/],
    ['coop365', /365\s?discount|coop\s?365/], ['netto', /\bnetto\b/], ['rema', /rema\s?1000/],
    ['lidl', /\blidl\b/], ['fotex', /f(ø|o|oe)tex/], ['bilka', /\bbilka\b/], ['meny', /\bmeny\b/],
    ['spar', /\bspar\b/], ['lovbjerg', /l(ø|o)vbjerg/], ['kobmand', /min k(ø|o)bmand/],
    ['dagli', /\bbrugsen\b/],
  ];
  for (const [k, re] of tests) if (re.test(t)) return k;
  return null;
}

// Varegrupper: P = pastel (lys baggrund), D = dyb farve (tekst)
export const CATEGORIES = [
  { key: 'frugt',   name: 'Frugt og grønt',        P: '#C9F2D6', D: '#1C6A3A', icon: 'ti-apple' },
  { key: 'brod',    name: 'Brød og bager',         P: '#FFF0B8', D: '#7A5A00', icon: 'ti-bread' },
  { key: 'mejeri',  name: 'Mejeri og æg',          P: '#CFE6FF', D: '#1C4F86', icon: 'ti-milk' },
  { key: 'kod',     name: 'Kød, fisk og pålæg',    P: '#FFD9E2', D: '#8E2343', icon: 'ti-meat' },
  { key: 'frost',   name: 'Frost',                 P: '#D3F3F6', D: '#0F5E66', icon: 'ti-snowflake' },
  { key: 'kolonial',name: 'Kolonial',              P: '#FFE2C7', D: '#8A4511', icon: 'ti-bowl' },
  { key: 'drikke',  name: 'Drikkevarer',           P: '#E7DEFF', D: '#4B33B0', icon: 'ti-bottle' },
  { key: 'snacks',  name: 'Snacks og slik',        P: '#FFD6F0', D: '#8C1F68', icon: 'ti-candy' },
  { key: 'baby',    name: 'Baby',                  P: '#DDE3FF', D: '#2F3E9E', icon: 'ti-baby-carriage' },
  { key: 'hus',     name: 'Husholdning',           P: '#E6F7C2', D: '#4A6510', icon: 'ti-spray' },
  { key: 'pleje',   name: 'Personlig pleje',       P: '#CFF5EA', D: '#0E6650', icon: 'ti-bath' },
  { key: 'dyr',     name: 'Dyr',                   P: '#F5E6D3', D: '#6B4423', icon: 'ti-paw' },
  { key: 'andet',   name: 'Andet',                 P: '#EFE9DD', D: '#5A5040', icon: 'ti-shopping-bag' },
];
export const CAT = Object.fromEntries(CATEGORIES.map(c => [c.key, c]));
export const DEFAULT_ORDER = CATEGORIES.map(c => c.key);

// Nøgleord -> varegruppe (simple delstrenge, matches i ordstart)
const KW = {
  frugt: 'æble banan pære appelsin citron lime mandarin klementin vindrue drue melon vandmelon ananas mango kiwi jordbær hindbær blåbær bær avocado tomat agurk salat iceberg spinat rucola kål hvidkål rødkål spidskål blomkål broccoli gulerod gulerødder kartoffel kartofler løg rødløg forårsløg porre hvidløg ingefær chili peberfrugt squash aubergine champignon svampe persille dild basilikum krydderurt purløg selleri majs ærter bønner radise rødbede pastinak sød kartofler frugt grønt grøntsag citrongræs koriander mynte timian rosmarin asparges'.split(' '),
  brod: 'rugbrød brød franskbrød boller bolle toast toastbrød pitabrød pita tortilla wraps wrap baguette flutes croissant kage wienerbrød kanelsnegl knækbrød rasp burgerboller pølsebrød naan'.split(' '),
  mejeri: 'mælk sødmælk letmælk minimælk skummetmælk kærnemælk yoghurt skyr ymer a38 fløde piskefløde madlavningsfløde creme fraiche cremefraiche smør smørbar kærgården ost skiveost revet mozzarella feta parmesan hytteost flødeost philadelphia æg æggehvider havremælk mandelmælk sojamælk margarine'.split(' '),
  kod: 'kylling kyllingebryst kyllingelår hakket hakkekød oksekød svinekød flæsk flæskesteg bacon skinke pølse pølser medister frikadeller leverpostej pålæg salami spegepølse rullepølse kalkun lam laks tun rejer fisk torsk fiskefrikadeller sild makrel mørbrad entrecote bøf koteletter kotelet'.split(' '),
  frost: 'frost frosne frossen frosset is ispind isvafler pizza pommes fritter frostgrønt ærter frosne bær'.split(' '),
  kolonial: 'pasta spaghetti makaroni lasagneplader ris nudler mel hvedemel sukker flormelis bagepulver gær havregryn müsli mysli cornflakes morgenmad ketchup sennep remoulade mayonnaise mayo olie olivenolie rapsolie eddike salt peber krydderi bouillon flåede tomater tomatpure hakkede tomater dåse kokosmælk honning syltetøj marmelade nutella peanutbutter nøddesmør kaffe te kakao suppe sauce dressing pesto tacos tacoskaller linser kikærter rosiner nødder mandler'.split(' '),
  drikke: 'vand danskvand mineralvand sodavand cola pepsi faxe juice appelsinjuice saft øl vin rødvin hvidvin rosé cider energidrik kakaomælk smoothie'.split(' '),
  snacks: 'chips slik chokolade kiks småkager popcorn peanuts saltstænger vingummi lakrids is guf'.split(' '),
  baby: 'bleer ble vådservietter babymad grød modermælkserstatning sut sutteflaske babyshampoo'.split(' '),
  hus: 'opvaskemiddel opvasketabs tabs vaskemiddel skyllemiddel køkkenrulle toiletpapir toiletpapir affaldsposer poser skraldeposer sæbe rengøring rengøringsmiddel klude svamp folie bagepapir fryseposer stanniol husholdningsfilm stearinlys lys batterier pærer kaffefilter'.split(' '),
  pleje: 'tandpasta tandbørste shampoo balsam deodorant deo barberblade barberskum creme hudcreme bodylotion plaster vatpinde vat bind tamponer håndsæbe solcreme panodil ipren'.split(' '),
  dyr: 'hundemad hundefoder kattemad kattegrus godbidder tyggeben hundeposer foder'.split(' '),
};
const KW_LIST = Object.entries(KW).flatMap(([cat, words]) => words.filter(Boolean).map(w => [w, cat]))
  .sort((a, b) => b[0].length - a[0].length);

export function guessCategory(name = '') {
  const n = name.toLowerCase();
  // hele ord først, så delstrenge (fx "kyllingebryst" → kød, "letmælk" → mejeri)
  for (const [w, cat] of KW_LIST) {
    const re = new RegExp(`(^|[^a-zæøå])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-zæøå]|$)`);
    if (re.test(n)) return cat;
  }
  for (const [w, cat] of KW_LIST) if (w.length >= 4 && n.includes(w)) return cat;
  return 'andet';
}

export const RECEIPT_CATS_DEFAULT = ['Dagligvarer', 'Elektronik', 'Hvidevarer', 'Hjem og have', 'Tøj', 'Bil', 'Andet'];
export const RECEIPT_CAT_STYLE = {
  'Dagligvarer':  { P: '#C9F2D6', D: '#1C6A3A', icon: 'ti-basket' },
  'Elektronik':   { P: '#FFF0B8', D: '#7A5A00', icon: 'ti-device-tv' },
  'Hvidevarer':   { P: '#CFE6FF', D: '#1C4F86', icon: 'ti-wash-machine' },
  'Hjem og have': { P: '#E7DEFF', D: '#4B33B0', icon: 'ti-plant' },
  'Tøj':          { P: '#FFD9E2', D: '#8E2343', icon: 'ti-shirt' },
  'Bil':          { P: '#D3F3F6', D: '#0F5E66', icon: 'ti-car' },
  'Andet':        { P: '#EFE9DD', D: '#5A5040', icon: 'ti-receipt' },
};
export const receiptStyle = c => RECEIPT_CAT_STYLE[c] || { P: '#FFE2C7', D: '#8A4511', icon: 'ti-tag' };
