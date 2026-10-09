// UK → US spellings the agency's us_english gate catches (wp-blog-template runs it as a
// blocking check for US clients). A word list, not a spell checker.

const UK: Record<string, string> = {
  colour: "color", colours: "colors", coloured: "colored", favourite: "favorite", favourites: "favorites",
  honour: "honor", neighbour: "neighbor", neighbours: "neighbors", neighbourhood: "neighborhood",
  neighbourhoods: "neighborhoods", neighbouring: "neighboring", labour: "labor", behaviour: "behavior",
  flavour: "flavor", odour: "odor", odours: "odors", humour: "humor", rumour: "rumor", harbour: "harbor",
  centre: "center", centres: "centers", metre: "meter", metres: "meters", litre: "liter", litres: "liters",
  fibre: "fiber", theatre: "theater", organise: "organize", organised: "organized", realise: "realize",
  realised: "realized", recognise: "recognize", prioritise: "prioritize", customise: "customize",
  customised: "customized", optimise: "optimize", optimised: "optimized", maximise: "maximize",
  minimise: "minimize", specialise: "specialize", specialised: "specialized", apologise: "apologize",
  analyse: "analyze", analysed: "analyzed", mobilisation: "mobilization", catalogue: "catalog", tyre: "tire",
  tyres: "tires", aluminium: "aluminum", grey: "gray", jewellery: "jewelry", travelling: "traveling",
  travelled: "traveled", cancelled: "canceled", cancelling: "canceling", modelling: "modeling",
  fulfil: "fulfill", enrol: "enroll", defence: "defense", licence: "license", practise: "practice",
  programme: "program", storey: "story", storeys: "stories", kerb: "curb", mould: "mold", mouldy: "moldy",
  plough: "plow", sulphur: "sulfur", sulphate: "sulfate", sulphates: "sulfates", whilst: "while",
  amongst: "among", learnt: "learned", spelt: "spelled", fortnight: "two weeks", tonne: "ton",
  tonnes: "tons", draughty: "drafty", gaol: "jail", manoeuvre: "maneuver", paediatric: "pediatric",
};

/** [found, US form] for every UK spelling in the text (each word once). */
export function usEnglishHits(text: string): [string, string][] {
  const seen = new Set<string>();
  const out: [string, string][] = [];
  for (const w of text.match(/[A-Za-z]+/g) ?? []) {
    const us = UK[w.toLowerCase()];
    if (us && !seen.has(w.toLowerCase())) {
      seen.add(w.toLowerCase());
      out.push([w, us]);
    }
  }
  return out;
}
