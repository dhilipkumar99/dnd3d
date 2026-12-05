// How many stories each building plausibly has, deduced from what the plan shows.
// A top-down battle map only draws one level, so upper floors are inferred from the
// building type and the ground-floor layout: load-bearing walls carry up, rooms get
// floors above them, and the largest spaces (courtyards, atriums, naves, great
// halls) are left open to the sky or the rafters.

export interface StoryConfig {
  stories: number;
  /** a name per story, ground first */
  labels: string[];
  /** leave this many of the largest rooms open (no floor above) */
  openLargest?: number;
  /** extra height per story (tall naves, great halls) */
  heightScale?: number;
  /** one line on why */
  why: string;
  /** areas (x0, y0, x1, y1 as fractions) where the art fools wall detection */
  clear?: [number, number, number, number][];
}

const one = (label: string, why: string, heightScale = 1): StoryConfig => ({ stories: 1, labels: [label], why, heightScale });

export const STORIES: Record<string, StoryConfig> = {
  apothecary: { stories: 2, labels: ['Shop & workroom', "Herbalist's quarters"], why: 'A shopkeeper lives over the shop; the glasshouse stays single-height.', openLargest: 1 },
  arena: one('Arena floor', 'Open-air bowl; the stands are terraces, not floors.', 1.2),
  bakery: { stories: 2, labels: ['Bakehouse', "Baker's family rooms"], why: 'Ovens below, living rooms above to share the warmth.' },
  bank: { stories: 2, labels: ['Banking hall & vault', 'Counting rooms'], why: 'Clerks and ledgers upstairs over a double-height banking hall.', openLargest: 1 },
  barracks: { stories: 2, labels: ['Mess & armory', 'Bunk rooms'], why: 'Soldiers sleep above the mess; the yard stays open.', openLargest: 1 },
  bathhouse: one('Baths', 'Steam rooms want high vaulted ceilings, not a floor above.', 1.4),
  beholder: one('Lair', 'A carved cavern.', 1.3),
  brewery: { stories: 2, labels: ['Brewhouse', 'Malt loft'], why: 'Grain is stored in a loft over the mash tuns.' },
  burrow: one('Burrow', 'Dug into a hillside.'),
  caravanserai: { stories: 2, labels: ['Stables & stores', "Travellers' rooms"], why: 'Classic two-storey ring of rooms around an open courtyard.', openLargest: 1 },
  church: one('Nave', 'One tall volume: nave, transept and apse.', 2.2),
  cistern: one('Cistern', 'Underground vaults.', 1.3),
  clocktower: { stories: 4, labels: ['Workshop', 'Gear room', 'Bell chamber', 'Clock face'], why: 'Tower floors stack up to the clock face.', openLargest: 1 },
  coachhouse: { stories: 2, labels: ['Carriage bays & stalls', 'Hayloft & grooms'], why: 'Hay and grooms sit above the horses; the yard stays open.', openLargest: 1 },
  courthouse: { stories: 2, labels: ['Courtroom & offices', 'Gallery & chambers'], why: "The courtroom rises double-height; judges' chambers are upstairs.", openLargest: 1 },
  cove: one('Sea cave', 'A natural cave.', 1.3),
  crypt: one('Crypt', 'Below ground.'),
  drow: one('Cavern', 'An Underdark cavern.', 1.4),
  frosthall: one('Great hall', 'A single great mead hall.', 1.6),
  galleon: { stories: 2, labels: ['Below deck', 'Main deck'], why: 'The plan shows the cabins below; the main deck sits over them.' },
  gatehouse: { stories: 3, labels: ['Gate passage', 'Murder room', 'Battlements'], why: 'Portcullis winches and murder holes above the gate.' },
  grove: one('Grove', 'Open air.'),
  guild: { stories: 2, labels: ['Guild hall', 'Offices & archive'], why: 'Masters work above the public halls.' },
  hospital: { stories: 2, labels: ['Wards', 'Surgeons & stores'], why: 'Wards below, staff and supplies above, open cloister kept.', openLargest: 1 },
  keep: { stories: 3, labels: ['Great hall', "Lord's chambers", 'Battlements'], why: 'A stone keep stacks hall, chambers and roof walk.', openLargest: 1 },
  lair: one('Lair', 'A volcanic cave.', 1.4),
  library: { stories: 2, labels: ['Reading halls', 'Upper stacks'], why: 'Galleried stacks around an open central atrium.', openLargest: 1 },
  lighthouse: { stories: 4, labels: ["Keeper's cottage", 'Store', 'Watch room', 'Lantern'], why: 'The tower climbs to the lantern.' },
  lodge: { stories: 2, labels: ['Lodge hall', 'Sleeping loft'], why: 'Hunting lodges sleep in the loft.' },
  manor: { stories: 2, labels: ['Ground floor', 'Bedrooms'], why: 'Family rooms over the reception rooms.', openLargest: 1 },
  mansion: { stories: 3, labels: ['Reception', 'Bedrooms', 'Servants & attic'], why: 'A grand house: reception, family, then servants under the roof.', openLargest: 1 },
  market: one('Market', 'Open stalls under awnings.'),
  mausoleum: one('Mausoleum', 'One sealed vaulted chamber.', 1.5),
  menagerie: one('Menagerie', 'Open enclosures.'),
  mill: { stories: 2, labels: ['Millstones', 'Grain loft'], why: 'Grain is hoisted to the loft and fed down to the stones.' },
  minehall: one('Mine hall', 'Hewn rock.', 1.4),
  monastery: { stories: 2, labels: ['Chapter & refectory', 'Dormitory cells'], why: "Monks' cells over the cloister walks; the cloister garth stays open.", openLargest: 1 },
  observatory: { stories: 3, labels: ['Study', 'Instrument room', 'Dome'], why: 'Stairs climb to the telescope dome.' },
  orphanage: { stories: 2, labels: ['Schoolroom & kitchen', 'Dormitories'], why: 'Children sleep upstairs.', openLargest: 1 },
  palace: { stories: 3, labels: ['State rooms', 'Royal apartments', 'Upper galleries'], why: 'Throne and state rooms below, apartments above, courtyards open.', openLargest: 2 },
  prison: { stories: 2, labels: ['Cell block', "Warden's level"], why: 'Guards and warden overlook the cells; the yard stays open.', openLargest: 1 },
  ruins: one('Ruins', 'Collapsed; nothing left upstairs.'),
  shrine: one('Shrine', 'Pavilions in a garden.'),
  skydock: one('Sky dock', 'Floating platforms.'),
  smithy: one('Forge', 'Forges need tall smoke-filled rooms.', 1.3),
  sunken: one('Temple', 'Half-drowned halls.', 1.3),
  tannery: one('Tannery', 'Open vats and drying sheds.'),
  tavern: { stories: 2, labels: ['Common room', 'Guest rooms'], why: 'The classic inn: drink downstairs, beds upstairs.', clear: [[0.37, 0.47, 0.67, 0.745], [0.4, 0.15, 0.53, 0.33], [0.55, 0.2, 0.72, 0.31]] },
  theater: { stories: 2, labels: ['Stage & stalls', 'Balcony'], why: 'A balcony rings the auditorium, which stays double-height.', openLargest: 1 },
  thievesden: one('Den', 'A cellar hideout.'),
  treehouse: one('Platforms', 'Platforms in the canopy.'),
  villa: { stories: 2, labels: ['Atrium & halls', 'Bedrooms'], why: 'Bedrooms over the halls around an open atrium.', openLargest: 1 },
  warehouse: { stories: 2, labels: ['Loading floor', 'Storage loft'], why: 'Goods are hoisted into the loft.' },
  warren: one('Warren', 'Tunnels.'),
  watchtower: { stories: 4, labels: ['Guard room', 'Barracks', 'Armory', 'Lookout'], why: 'A tower climbs to the lookout.', openLargest: 1 },
  witchhut: one('Hut', 'A hut on stilts.'),
  wizardtower: { stories: 5, labels: ['Entry hall', 'Library', 'Laboratory', 'Bedchamber', 'Observatory'], why: 'Wizard towers are tall by tradition.' },
};

export function storyConfig(id: string): StoryConfig {
  return STORIES[id] ?? { stories: 1, labels: ['Ground'], why: 'Uploaded map: add stories in the Stories panel.' };
}

/** labels for n stories, padding with generic names when the user adds floors */
export function storyLabels(cfg: StoryConfig, n: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(cfg.labels[i] ?? (i === 0 ? 'Ground' : `Floor ${i + 1}`));
  return out;
}
