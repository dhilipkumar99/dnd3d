// How the map drawer groups the bundled maps: a category (the map's `cat` in maps.json),
// then a subcategory. Every bundled map belongs to exactly one subcategory (see tests).

export interface SubCategory { id: string; label: string; maps: string[] }
export interface Category { id: 'buildings' | 'terrain'; label: string; subs: SubCategory[] }

export const CATEGORIES: Category[] = [
  {
    id: 'buildings', label: 'Buildings', subs: [
      { id: 'trade', label: 'Taverns & Trade', maps: ['tavern', 'bakery', 'apothecary', 'brewery', 'smithy', 'tannery', 'market', 'warehouse', 'guild', 'bank', 'coachhouse', 'caravanserai', 'mill'] },
      { id: 'homes', label: 'Homes & Estates', maps: ['manor', 'mansion', 'villa', 'palace', 'lodge', 'orphanage', 'treehouse', 'witchhut', 'burrow'] },
      { id: 'temples', label: 'Temples & Tombs', maps: ['church', 'shrine', 'monastery', 'sunken', 'grove', 'mausoleum', 'crypt'] },
      { id: 'civic', label: 'Civic & Arcane', maps: ['courthouse', 'library', 'observatory', 'wizardtower', 'hospital', 'theater', 'bathhouse', 'clocktower', 'menagerie', 'arena'] },
      { id: 'military', label: 'Forts & Prisons', maps: ['keep', 'barracks', 'gatehouse', 'watchtower', 'frosthall', 'prison'] },
      { id: 'docks', label: 'Docks & Ships', maps: ['galleon', 'lighthouse', 'cove', 'skydock'] },
      { id: 'dungeons', label: 'Dungeons & Lairs', maps: ['lair', 'beholder', 'drow', 'warren', 'thievesden', 'minehall', 'cistern', 'ruins'] },
    ],
  },
  {
    id: 'terrain', label: 'Terrain', subs: [
      { id: 'forests', label: 'Forests', maps: ['forest-clearing', 'forest-crossroads', 'large-forest-path', 'forest-encampment', 'autumn-forest', 'cherry-blossom-path', 'bamboo-grove'] },
      { id: 'water', label: 'Rivers & Lakes', maps: ['forest-waterfall-isometric', 'river-ford', 'river-rapids', 'troll-bridge-creek', 'ruined-bridge-gorge', 'jungle-river', 'lakeside-dock', 'highland-lochside', 'hot-springs-basin'] },
      { id: 'swamps', label: 'Swamps', maps: ['swamp', 'mangrove-delta', 'reed-marsh-heron-lake'] },
      { id: 'coasts', label: 'Coasts & Islands', maps: ['tropical-beach', 'coastal-cliff-beach', 'tide-pool-shore', 'basalt-column-coast', 'coral-reef-shallows', 'rocky-island'] },
      { id: 'mountains', label: 'Mountains & Canyons', maps: ['mountain-pass', 'mountain-crossroads', 'canyon', 'badlands-mesas', 'cave-entrance-hillside', 'dwarven-quarry', 'petrified-forest', 'sinkhole-meadow'] },
      { id: 'snow', label: 'Snow & Ice', maps: ['snowy-forest-road', 'frozen-lake', 'glacier-crevasse', 'frost-giant-boulder-field'] },
      { id: 'desert', label: 'Desert & Fire', maps: ['desert-oasis', 'desert-caravan-camp', 'salt-flat', 'sand-buried-ruins', 'volcanic-field'] },
      { id: 'fields', label: 'Fields & Camps', maps: ['farmland-road', 'sunflower-meadow', 'lavender-vineyard', 'moor-stone-circle', 'bandit-camp'] },
      { id: 'dark', label: 'Haunted & War-torn', maps: ['dark-haunted-forest', 'cursed-blight-forest', 'goblin-thicket', 'graveyard-hill', 'battlefield-aftermath', 'scorched-village-outskirts'] },
      { id: 'magic', label: 'Fey & Wondrous', maps: ['enchanted-forest', 'misty-fey-glade', 'mushroom-forest', 'crystal-cavern', 'meteor-crater', 'floating-sky-islands'] },
    ],
  },
];
