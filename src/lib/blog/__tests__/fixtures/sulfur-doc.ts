// The reference post Bryce called perfect (callbelieveplumbing.com/sulfur-smell-in-hot-water/),
// rebuilt as a template config. Used by the doc / render tests and the visual check.
import type { DocContext } from "@/lib/blog/doc";

const p = (n: number, s: string) => Array.from({ length: n }, () => s);

export const SULFUR_CTX: DocContext = {
  domain: "callbelieveplumbing.com",
  sitePages: [
    { title: "Water Heater Maintenance", url: "https://callbelieveplumbing.com/services/maintenance/" },
    { title: "Water Softeners", url: "https://callbelieveplumbing.com/services/water-softeners/" },
    { title: "Water Heater Repair & Replacement", url: "https://callbelieveplumbing.com/services/repair-replacement/" },
    { title: "Contact Us", url: "https://callbelieveplumbing.com/contact-us/" },
  ],
  recentPosts: [
    { title: "How Long Do Water Heaters Last?", url: "https://callbelieveplumbing.com/how-long-do-water-heaters-last/", image: "https://callbelieveplumbing.com/a.jpg" },
    { title: "Why Is My Water Heater Leaking?", url: "https://callbelieveplumbing.com/water-heater-leaking/", image: null },
    { title: "Tankless vs Tank Water Heaters", url: "https://callbelieveplumbing.com/tankless-vs-tank/", image: "https://callbelieveplumbing.com/b.jpg" },
  ],
  reviews: [
    { id: "rev1", name: "Josephine M.", text: "They flushed our water heater and the rotten egg smell was gone the same day. Friendly, on time and honest about what we needed." },
  ],
};

export const SULFUR_DOC = {
  promise: "Why Your Hot Water Smells Like Rotten Eggs, and How to Fix It",
  dek:
    "You turn on the shower expecting a relaxing rinse and get a blast of rotten eggs instead. Not exactly the relaxing shower you had in mind. " +
    "The good news is that a sulfur smell in hot water almost always comes from the water heater, not your pipes. In this post, we'll walk through the four causes and how to get rid of it for good.",
  blocks: [
    {
      type: "section",
      heading: "What Causes a Sulfur Smell in Hot Water?",
      paragraphs: [
        "A sulfur smell in hot water usually starts inside the tank, where warm water, minerals and the anode rod meet.",
        ...p(6, "Hydrogen sulfide gas forms when sulfates in the water react inside a warm tank, and you notice it most right after the heater has been sitting overnight with no hot water drawn."),
      ],
    },
    { type: "h3", heading: "#1 The Anode Rod Is Reacting With Sulfates in the Water" },
    {
      type: "prose",
      paragraphs: [
        'A magnesium anode rod can react with sulfates and release hydrogen sulfide. Swapping it for <a href="https://callbelieveplumbing.com/services/maintenance/">a different type of anode rod</a>, usually aluminum-zinc, often fixes it.',
        ...p(5, "The rod protects the steel tank from rust by corroding first, which is exactly why it reacts so readily with whatever is dissolved in your water supply over the years."),
      ],
    },
    { type: "callout", kind: "key", label: "Quick check: hot vs. cold", html: "If the cold water has no odor but the hot water does, the problem is inside the water heater, not your well or the city supply." },
    { type: "media", n: 1 },
    { type: "h3", heading: "#2 Sulfate-Reducing Bacteria Are Growing in the Tank" },
    { type: "prose", paragraphs: p(6, "Bacteria that feed on sulfates thrive in lukewarm tanks, especially when the thermostat is set low or the heater sits unused for a long trip.") },
    { type: "also_read", url: "https://callbelieveplumbing.com/water-heater-leaking/" },
    { type: "h3", heading: "#3 A Water Softener Is Speeding Up the Reaction" },
    {
      type: "prose",
      paragraphs: [
        'Softened water can speed up the anode reaction. If you have a <a href="https://callbelieveplumbing.com/services/water-softeners/">water softener</a>, the rod choice matters even more.',
        ...p(4, "Softeners swap hardness minerals for sodium, and that change in chemistry is enough to make an ordinary magnesium rod corrode faster than it was ever designed to."),
      ],
    },
    { type: "section", heading: "Is It Safe to Use Hot Water That Smells Like Sulfur?", paragraphs: p(5, "The short answer is yes, it is generally safe at the low levels a water heater produces, but it is unpleasant and worth fixing before it gets worse.") },
    { type: "review", reviewId: "rev1" },
    {
      type: "steps",
      heading: "How to Get Rid of the Sulfur Smell in Hot Water",
      items: [
        { title: "Turn off the power or gas", body: "Shut the heater down and let the water cool so nobody gets scalded." },
        { title: "Flush the tank", body: "Drain a few gallons until the water runs clear, then refill the tank." },
        { title: "Raise the temperature briefly", body: "Run the tank at 140°F for a few hours to kill bacteria, then set it back." },
      ],
    },
    { type: "also_read", url: "https://callbelieveplumbing.com/how-long-do-water-heaters-last/" },
    {
      type: "section",
      heading: "When to Call a Plumber About a Rotten Egg Smell",
      paragraphs: [
        'If the smell comes back after a flush, or your <a href="https://callbelieveplumbing.com/services/repair-replacement/">water heater is leaking</a>, it is time for a professional.',
        ...p(3, "A plumber can replace the anode rod, check the dip tube and test the water so the fix actually lasts instead of coming back in a few weeks."),
      ],
    },
    { type: "also_read", url: "https://callbelieveplumbing.com/tankless-vs-tank/" },
    {
      type: "section",
      heading: "Bottom Line",
      paragraphs: [
        "A sulfur smell in hot water is caused by the anode rod or bacteria reacting with sulfates inside the water heater.",
        ...p(2, "Flushing the tank and swapping the anode rod fixes most cases, and a plumber can handle the rest quickly and safely for you."),
      ],
    },
  ],
  disclaimer:
    "This guide is general information only. Turn off the power or gas before draining a water heater. Water at 140°F scalds in seconds. If you smell gas or see a leak, call a licensed plumber.",
  cta: { headline: "Fast. Honest. Local.", body: "That's Believe Plumbing. We fix water heaters across Sandpoint, Hayden and North Idaho." },
  relatedServices: ["https://callbelieveplumbing.com/services/maintenance/"],
  relatedPosts: ["https://callbelieveplumbing.com/how-long-do-water-heaters-last/", "https://callbelieveplumbing.com/tankless-vs-tank/"],
};
