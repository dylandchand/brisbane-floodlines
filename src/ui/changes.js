// "What changed", shown in the About drawer: what changed for visitors, newest first. One line per change, in plain
// words: new things to see or do, recordings made again, new data, and fixes that change what the site says. Leave
// out work a visitor can't see (tooling, tests, refactors). Dates are Brisbane time, the day the change reached
// `main`. Add a line at the top of the newest day (or a new day) with every change of that kind; once a day is over
// six weeks old, fold its lines into a summary for its month (`to` gives a summary's last day).
const CHANGES = [
  { date: "2026-12-23", items: [
    "Floodwater in the streets mirrors the buildings, trees and sky round it from the first moment, and on phones too, where it had looked like wet dirt.",
    "Walk the streets and Stand here put you in the open, looking down the street, not against a window, and the camera no longer comes down through walls or awnings.",
    "In the story, How deep did it get here? shows its card again, and the stop that asks you to guess is called Still rising until you have.",
    "Where the map ends, the Story Bridge carries on across the river, the suburbs beyond have windows and trees, and the river is river-coloured.",
    "On phones, the story's Standing in it stands you in the street, and with a phone held sideways the cards leave more of the street in view.",
    "On phones, the trees near you have leafy, ragged edges, where they had looked like smooth green boulders.",
    "Street names are left out where a building hides the street, instead of lying across the building's front.",
    "Windows on low old walls, such as St Stephen's Chapel's, are glass to the top of their arches, and roofs that stood in a tower's shade in the photo are no longer black.",
    "Dark balls no longer show inside the crowns of trees you stand under, the line mud leaves on shop windows is straight, and nobody wades through the flood in the middle of the night.",
    "Boxy white cars no longer stand about in the streets: they were cars left behind where they had last been drawn from afar.",
    "The Convention Centre's round columns on Grey Street are no longer striped after dark.",
    "Statues are standing figures, and slim pines have branches all the way up, where they had been poles with a few black tufts.",
    "The bare bank of earth on Albert Street, a building site when the ground was measured, has a builder's hoarding along it.",
    "After dark, streets with no lamps left alight and the ground under the expressway are dim, not black.",
    "The site opens on a menu: follow the 2011 flood, see it in pictures, walk the streets, replay any of the three floods, or find a street. On a computer the city gets ready behind it while you choose.",
    "On a phone you can follow the 2011 flood in five pictures with captions, with nothing to steer. The 3D city, a bigger download, opens only when you ask for it.",
    "A Menu button on the map, in the story and in the street takes you back to the start, and Carry on returns you to where you were. The browser's Back button works the same way.",
    "Two buttons beside the zoom turn the map.",
    "The Kangaroo Point cliffs have the tan and pinkish rock of the real ones, with a rough stone wall and a steel rail along the top.",
    "On a computer, puddles mirror the buildings round them by day, where they had looked like frost on the paving.",
    "Muddy floodwater hides the road and its painted lines within a few centimetres, and after dark it is dark water with the street lamps drawn out across it, not a brown glow.",
    "Street lamps light the lines painted on the road, which had turned black at night, and mud dulls them as it does the road.",
    "More cars, utes and buses drive round the city, by day and at night, where the streets looked deserted once the river was up.",
    "City Hall's clock and the General Post Office's tell the time of the flood you are watching.",
    "Water and glass get their reflections sooner after the page opens.",
    "Bridge names on the map are light enough to read on their dark labels.",
    "On phones, an open building card steps aside while you choose where to stand.",
    "With a phone held sideways, the story card keeps its title, its way out and Next on the screen, the walking circle no longer covers Play, and the first card ends above the time bar.",
    "On older iPhones (iOS 16 to 17.4) the cards have their background and colours; before, they were black words with nothing behind them.",
    "The About and Limits page keeps its close button on the screen wherever you are in it. On phones there had been no way out in sight.",
    "The paving in Queen's Gardens and other squares no longer has near-black bands across it.",
    "The mud a flood leaves covers drain lids and grates too, where they lay clean and pale in it.",
    "Footpaths run level with their kerbs along shopfronts, where they used to rise and dip like waves: on Eagle Street, Roma Street, beside Anzac Square and on many more. Some that flood stay bumpy, so the water's edge stays close to where the model puts it.",
    "The soft shade round posts and people's feet is smooth, where it was a patch of dots.",
    "Stones on steep river banks keep their shape, where they were stretched down the slope.",
    "Shrubs on South Bank's rainforest walk no longer poke through the fence beside it.",
    "Feathery trees such as jacarandas keep whole, leafy crowns against a bright sky, where they broke into dots.",
    "Shop signs sit over their own windows and doors along bent walls, where some had slipped metres to the side, and walls shared by two buildings no longer show through each other.",
    "People close their umbrellas under awnings and covered bridges, and open them again as they step back into the rain.",
    "At night, on a computer, the flame at the Shrine of Remembrance lights the columns and floor round it.",
    "Shrubs on South Bank's rainforest walk no longer grow through its wall, and on phones they look like shrubs, not green balls.",
    "Low walls round squares and gardens are pale concrete, stone or brick again: they were drawn almost black.",
    "South Bank's rainforest walk is planted with leafy shrubs and tree ferns with real fronds, where there were smooth green balls and umbrellas.",
    "Grass under park trees is thin and dull instead of bright lime, which showed most in rain.",
    "Bare walls get their detail: the back of the South Bank Piazza's seating has its frames, ribs, doors and a handrail, and bridge concrete has joints and streaks that darken in the rain.",
    "By the Kurilpa Bridge the road forks as it should: the footpath, garden bed and trees no longer end in a straight cut, and a hole in the ramp is paved.",
    "Roofs, bridge decks and stone paving darken in the rain, and walls on slopes no longer show a stray wet band.",
    "The Shrine of Remembrance stands in Anzac Square, where there was a bare mound: its 18 columns and flame, the stairs round it that you can climb, and the stone walls below Ann Street.",
    "Street lamps stand at the kerb and reach out over the road. Before, some stood in the middle of it.",
    "You can walk Turbot Street all the way: it passes under the building that used to stand across it.",
    "Late at night the cafés are empty and closed shops turn their lights down.",
    "Street bins have a proper shape, with a slatted body, an opening and a steel lid, and lamp posts taper up from a base plate.",
    "After the flood the mud looks like mud: worn thin where cars have driven, thick between the wheel tracks and, on a computer, cracked where it has dried.",
    "On a computer, puddles mirror the sky in the rain by day, instead of lying on the paving like brown stains.",
    "Fixed: the Convention Centre's windows no longer break up into static.",
    "The edge of the flood on dry paving is dark and damp instead of a pale blue rim, drain lids get wet with the street, and odd strips of blue brick no longer cut across park paths.",
    "At night, traffic lights leave narrow streaks on a wet road instead of coloured patches, office lobbies light up as whole rooms, and bus shelter posters no longer glare.",
    "In the rain, bridges get as wet as the streets: footpaths darken, and water lies in thin films that catch the sky. Under the footbridges' own roofs, now clean pale panels, you stay dry.",
    "Debris drifts down flooded streets on foot: branches, leaves, planks, bottles, boxes and now and then a wheelie bin, carried by the flood's own current. It turns, gathers against walls and fences, and is left lying where the water goes down.",
    "On the river, logs and mats of leaves go round the bridges' piers, and a piece of a pontoon comes past now and then.",
    "The current parts round your legs as you wade, and thin broken lines of foam run along walls, kerbs and behind posts where the water is fast. Still water stays clear.",
    "Lawns look like grass at your feet, the grass along their edges is soft and green instead of dark spikes, and the ground under park trees is worn earth, thin grass and fallen leaves.",
    "The stone on steep banks and cuttings looks like laid stone up close: rounded blocks in their own greys, with grit, lichen and weeds in the gaps.",
    "Six more buildings in the city look like themselves: the General Post Office, the Wintergarden's metal front on Queen Street Mall, the old Bank of New South Wales, Naldham House with its green dome, the Port Office Hotel and Smellie's warehouse.",
    "Shop shelves seen from across the street look like shelves, bus shelters stand clear of the trees, and the brown walls at the ends of streets on the map's edge are gone.",
    "On phones the streets have their shopfronts, with the same names as on a computer, and trees nearby have leafy outlines instead of looking like green balloons.",
    "On a computer, street lamps shine back from the paving on a wet night in long broken streaks.",
    "Lawns and the ground under trees stay green in the rain and beside the water, instead of turning to grey mirrors.",
    "As the water drops it leaves its mud behind, up to the height it reached: on walls and, on a computer, on posts, tree trunks and benches.",
    "Bridge roads have real asphalt under your feet, wet in the rain, instead of flat blue-grey.",
    "South Bank's Arbour has real-looking bougainvillea close up (on a computer), the benches have slats, arms and legs, the mall's planters hold leafy shrubs, and café umbrellas have a proper shape.",
    "Birds, on a computer: ibis feed on the lawns and round the bins and take off if you walk at them, gulls circle over the river, and flying foxes cross the sky at dusk.",
    "On partly cloudy days, patches of cloud shade drift over the city and the streets with that hour's wind.",
    "Fixed: the light on a street no longer jumps a moment after you press Play; it follows the sun and the clouds in small steps.",
    "On the river bridges some people stop at the rail and look at the flood, a hand on it, pointing or taking a picture, then walk on.",
    "Street lamps and traffic lights fail as the flood reaches them: a lamp near you stutters and dies, its light on the ground goes with it, and flooded blocks stand dark against the lit ones.",
    "Flooded streets at night no longer look like black tar on a phone: the water picks up the sky and the street lamps, drawn out in the ripples.",
    "Fast water now parts round the piers of the big bridges, and you stop at the roots of the big figs instead of walking into them.",
    "On a computer you now have a shadow of your own on foot: it walks and runs with you when the sun is out.",
    "Shadows are sharp where people, benches and cars touch the ground, and soften with height, as they do in real sun. They used to be smudges.",
    "Rain feels like rain on foot: you can see it fall and lean with the wind, it splashes on the road, rings spread on puddles and floodwater, and a downpour hides the far end of the street in haze. Under an awning or a bridge the ground stays dry, and water drips off the edge.",
    "Fixed: opening the page in the middle of a downpour no longer shows dry streets.",
    "Fixed: at night a car's headlights no longer turn the whole road in front of it pale.",
    "On the Neville Bonner Bridge you can walk out onto the viewing platform beside the mast, up to its rail.",
    "Fixed: roads, paths and boardwalks on the bridges no longer look too brown up close.",
    "Fixed: the roads and paths on the bridges no longer show fine dark stripes when you walk over them.",
    "Fixed: a pale, jagged patch on the Neville Bonner Bridge's walkway, beside its mast.",
  ] },
  { date: "2026-12-22", items: [
    "The first view shows less at once: one sentence that says what the river is doing, the three floods, Play, the story and a walk. Everything else is one press away under More to see. Council's map, the other floods' outlines and the past flood lines stay off until you ask for them.",
    "A flooded building now has a pink edge as well as a pink roof: a band round its walls, sitting on the water, so you can see where the water has reached.",
    "On foot, a plain card says how deep the water at your feet is, and the time bar is the same one as on the map. Times read like 2:30 pm everywhere, and the time bar marks the river's height now and at its peak.",
    "Easier to use on a phone: fewer text sizes, nothing cut off or covering anything else, and bigger buttons within reach of a thumb.",
    "Eight buildings on the main walks now look like themselves: MacArthur Chambers, Tattersall's Club, the Regent Building and Brisbane Arcade in the city, and South Brisbane Station, the Convention Centre, the Terminus hotel and the brick offices on Fish Lane across the river.",
    "People on the street hold up when you stand next to them: faces, hands, hair and shoes, different ages, heights and builds, and clothes for the day, with hats and sunglasses in the sun and umbrellas and rain jackets in the rain.",
    "Cafés have life: people eat, drink and talk at the outdoor tables, and somebody comes out with a tray now and then. Tables empty when a place shuts, loses its power or the water comes near.",
    "Cars, utes, vans and buses look like the real thing up close, with seats behind the windows, working brake lights and indicators, and people aboard the buses. Drivers ease to a stop, and brake for people crossing and for you.",
    "In a flood, parked cars float at the depths real cars floated at in a UNSW tank test: about 60 cm for a small car and more for a large one, tail first. When the water drops they are left out of place, with mud up to the line it reached.",
    "On a computer, roads look driven on, with wheel tracks, joints, patches and worn paint. Wet streets shine and hold puddles where they dip, and once a flood has gone a pale film of dried mud stays behind, ending at a line of leaves and twigs.",
    "Fixed: you can no longer walk through the piers of the big bridges, people go in and out by each shop's own door, puddles beside a kerb no longer have straight, jagged edges, and lane lines no longer show through shallow floodwater.",
    "The flood story has new pictures at every stop: you stand at a street drain and watch the river come up through it, see Grey Street under the deepest water, and see each flood's first and last view from over South Bank. The cards are shorter, and each picture has one label.",
    "The site now opens on the January 2011 flood, the bigger of the two recent ones, on the sunny afternoon before its peak. 2022 and 1974 are one press away.",
    "Floodwater in the streets reflects buildings and lamps properly, goes dark at night, and ripples and froths where a current meets a tree or a post.",
    "Walking in soon after the map opens is smoother, with fewer pauses while the streets fill in, and a flooded street shows its water from the first moment.",
    "On slower computers the picture settles on a suitable quality straight away instead of stepping down over a minute.",
    "In browsers without WebGPU (the newer way of using the graphics card) the map opens in about 20 seconds instead of a minute, with a simpler picture at street level.",
    "On a computer, shopfronts look like places you could walk into: set-back doors with frames and handles, window frames and low walls that stand out from the wall, raised signs with crisp names, signs hung over the footpath, menus, and window displays to suit each kind of shop.",
    "Tap a building and the answer is one look: how deep the water got, an adult standing in it, and the three floods side by side. Everything else is under Details. The depth is the deepest point along the building's walls, and the card now says so.",
    "Trees and garden beds look like leaves, bark and planting, up close and from the map, instead of smooth green blobs.",
    "Cloudy and rainy hours are brighter and clearer, with real-looking clouds, and sunsets change smoothly into night. In sun, trees and towers no longer look hazy, and awnings now shade the footpath.",
    "Depth words match a 1.7 m adult: water is neck deep from 1.4 m, head deep from 1.5 m and over an adult's head from 1.7 m.",
    "The map opens much sooner on a computer: in Chrome or Edge a first visit waits 10 to 15 seconds instead of about a minute, and the streets fill in their detail while you look around; Firefox opens faster too.",
    "Every street has a more real look on a computer: softer light that bounces between buildings, photographed brick, stone, concrete and asphalt, and brown floodwater with fine ripples that looks like water in the sun.",
    "On a computer, shop signs now carry the names of today's shops, on the buildings and street sides they open on.",
    "Buildings lose their power once floodwater reaches their door: no lit windows, signs or open shops for the rest of the flood.",
    "Fixed: South Bank's roofs turn pink, not black, when water reaches them, and lights at Queen's Wharf go out with the rest.",
    "Easier to read: shin deep sits between ankle and knee deep, the pink numbers on dark cards are brighter, the peak's label stays on a phone's screen, and the pink-roof note no longer covers the help card.",
    "Roofs look built rather than printed: the aerial photo on them keeps its contrast, the 2019 LiDAR's own bumps light and shade them (air-conditioning, skylights, upstands) with small shadows that follow the sun, plant rooms stand in their measured shapes, more pitched and heritage roofs slope as they really do, and the made-up boxes and fans are gone.",
  ] },
  { date: "2026-12-21", items: [
    "On foot you can walk onto bridges, ramps, boardwalks and stairs and along them at their own height, and walk underneath on the ground; parapets, rails, barriers and the bridges' masts and posts stop you, and people walk on them too. Decks now meet the streets and each other without steps, gaps or floating pieces, railway bridges carry their tracks as one deck instead of stacked slabs, and new stairs take Queen's Wharf's raised walkways down to the street.",
    "From the map, towers keep their floors and windows as a soft pattern out to the edge of view and read as glass, each a shade of its own; pink roofs keep the roof's own look under a softer pink (full magenta after dark).",
    "The river and floodwater from the map are a calmer, greyer blue, darker in the deep channel and paler toward the banks, with the current shown as broad soft streaks instead of thin white lines; rain from the map is a fine light veil instead of long streaks across the screen.",
    "The map looks clearer: the miniature blur is gentler and fades as you zoom out, cloudy mornings have more life and sunny afternoons less glare, and the land fades into the sky at the horizon instead of a grey wall.",
    "Walking feels like walking: you speed up and slow down, your view rises and falls with each step and dips down a kerb, ← → or Q and E turn, and a click lets the mouse look round until Esc. Trees, posts, benches, shelters, kiosks, fences, bridge piers and cars now stop you, and a railing marks the model's edge. Head movement can be turned off in Settings.",
    "Trees, palms, grass and garden shrubs move in the wind: as hard and from where Brisbane Airport's record says it blew at that hour (a light sea breeze outside the recorded floods), with gusts running across the city.",
    "People get out of floodwater by the shortest way to dry ground and don't walk into water they'd turn back from; nobody paces back and forth or walks in circles, and people watching the flood stand spaced along its edge on dry ground.",
    "On a computer, the map now shows the blocks round the city centre faintly, and the suburbs under the mouse when you point past the model's edge.",
    "Fixed a grey line across the screen when looking out past the model.",
    "Smoother shading: no more grain over the lower half of a tilted view.",
    "Smoother over a long visit: the automatic picture quality no longer drops to its lowest for minutes after Watch it rise or another busy moment.",
    "A building's card now charts the water at its door through all three floods, says how many runs of the model wet it (as dots), and can make a picture of it to share.",
    "Queen's Wharf's riverside is lit at night: lamps along the resort's river frontage and the bank, and the Star Grand's lower floors lit, where the wall and floodwater had been near black.",
    "Small fixes: flood-line labels stay on a phone's screen, the walking time bar fits on one line at 1024 px, the map credit keeps clear of the story card, and the loading screen no longer throws an error after it has gone.",
    "This list, and the site's version at the foot of this drawer.",
    "Drawings on the story's cards from the model's own numbers: the river's slope, the drain that lets the river in, buildings wet hour by hour, and a gauge board for your guess.",
    "See it dry: hold the sun button (or H) to see the same view on a normal day, with the river at high tide.",
    "Watch it rise: from a building's card, stand at its door while the flood comes up to it.",
    "A shorter flood story: seven stops, about three minutes, with side trips, and an ending that sums the flood up.",
    "Story corrections: 1974's peak is now given as published (5.45 m) beside the 5.43 m of the hourly readings replayed; the river's height above a normal tide is worked out, not rounded to \"about a metre\"; and the ending says the river has passed major flood level three times since 1974 (it had said \"floods this size have come three times in 50 years\").",
    "Fixed: on about 4% of walls a flood line stood above ground that flood never reached; each wall now takes its line from the street in front of it, and the labels measure from the same ground as the building card.",
    "Flood lines on the walls: each real flood's highest water painted along building walls with its year, as Brisbane marks its floods.",
    "The story's figures are right from a stop's first moment (the peak card had said 16 buildings until it landed on 73), and depth words (knee, waist, chest deep) mean the same everywhere, with what each depth means for people and cars.",
    "The site no longer loads anything from other websites (fonts and the elevation file reader are part of it), and every data file's licence is listed.",
    "Fixed: a recording that fails to load now stops with a note instead of hanging.",
  ] },
  { date: "2026-12-20", items: [
    "Streets at eye level: fences, walls, steps with handrails, drain grates and manhole lids from Council's network, bike racks, bubblers, entry canopies, street numbers, car park entrances, driveways, cycle lanes and footpath paving by Council's streetscape class.",
    "The Mansions on George Street modelled by hand; heritage buildings floodlit at night.",
    "People give way, notice you, sit on benches and at café tables, and gather to watch the floodwater; a few speak, only to repeat what the model shows.",
    "Cars have shapes (hatch, sedan, SUV, ute, van, truck, bus, taxi) and the colours Brisbane's traffic has.",
    "Paving that carries to the horizon, lawns with mowing stripes and planted beds, and park benches beside paths, facing them.",
    "Pick the outline on the map: none, Council's map, or another flood's furthest reach, one at a time.",
    "A simpler loading card: choose \"Follow the 2022 flood\" or \"Look around on my own\".",
  ] },
  { date: "2026-12-19", items: [
    "The flood story is the way in, with something to do at each stop: guess the peak, drag through the fastest hour, stand in the street.",
    "A new look: one sentence that says what is happening, a time bar along the bottom, and everything else under More.",
    "Sound is quiet and only ever starts when you turn it on; the running-water sounds that read as wind are gone.",
    "Phones: iPhones start on WebGL 2 (WebGPU could freeze them), a lighter drawing on phones (an iPhone went from about 18 to 45 frames a second), and less memory.",
    "The loading video starts sooner and no longer freezes on its first frame.",
  ] },
  { date: "2026-12-18", items: [
    "A faster first load (about 17 s instead of 45–56 s in Chrome on the test machine), without long freezes, behind a drone flight over the floods.",
    "Fixed: in Firefox the city's towers weren't drawn.",
    "Trees from 90 to 400 m look leafy; Queen Street Mall at night is less glaring; ground the water has just left is dark wet mud with a tide line.",
    "A new picture for shared links: the CBD skyline across the river.",
  ] },
  { date: "2026-12-17", items: [
    "South Bank by hand: the Arbour, Streets Beach, the Wheel, the Pagoda, the Piazza and the promenade.",
    "The land beyond the model: hills, suburbs and the river out to 12 km, seen from street level.",
    "Upper floors from the street: floor bands, blinds, and glass that mirrors the city.",
    "Detail fits the machine: a quick test at load picks the starting level, with a new Lite level, and less is drawn from afar.",
  ] },
  { date: "2026-12-16", items: [
    "Flights and the tour no longer stutter.",
    "The weather of the day: cloud, rain and haze by the half hour from Brisbane Airport's records.",
    "The river's current drawn, with drifting debris and wakes at bridge piers (the model holds the river; it doesn't model its flow).",
    "Up close: people with faces and hands, leafy trees, windows with depth, open shops with OSM's shop names, floodwater you can see into at your feet.",
    "Roofs from the 2022 aerial photo, riverbanks of rock and mud, furnished malls and squares, and lights under bridges.",
  ] },
  { date: "2026-12-15", items: [
    "People on the footpaths, fewer at night and as the river rises, kept out of the water.",
    "Night at street level: rooms behind lit windows, lamp pools, wet ground mirroring lamps and traffic lights.",
    "Landmarks by hand (City Hall, Treasury, Customs House, Parliament House, St Stephen's, Queen's Wharf, QPAC, GOMA and others) and the named river bridges.",
    "Roof shapes and bridge deck heights from the 2019 LiDAR; each building's glass and wall colour where measured.",
    "Shadows reach across the city when walking, and glass reflects the street.",
  ] },
  { date: "2026-12-14", items: [
    "Floodwater at street level: brown, murky, reflecting the street, with a wake as you wade.",
    "In a flood, traffic leaves flooded roads, which are barriered off, and parked cars float.",
    "Buildings by type (heritage stone and brick, flats with balconies, shopfronts), traffic lights, street and parking signs, moving traffic, road markings, kerbs and awnings.",
    "Trees moved out of the roads to where their trunks stand.",
  ] },
  { date: "2026-12-13", items: [
    "Set another flood's furthest reach beside the one playing, as a purple line.",
    "The Convention Centre and other buildings that had been missing are drawn, and Queen's Wharf stands at its published heights.",
    "A trial on 2 m cells scored the same as 5 m against Council's maps, so the site stays on 5 m.",
  ] },
  { date: "2026-12-08", to: "2026-12-12", items: [
    "The first days: Brisbane's CBD built from the State's LiDAR and OpenStreetMap, and the 2022, 2011 and 1974 floods replayed from the river levels recorded at the City gauge, with a sloping river and Council's stormwater drains.",
    "Scored against Council's maps of where each flood reached: 0.79 (2022), 0.85 (2011), 0.73 (1974).",
    "Recordings made again on 11 Dec (the drains start filled from the river) and 12 Dec (the model's water budget balanced): scores unchanged; the busiest hours moved by up to 4 buildings.",
    "Tap a spot or building to inspect it, walk the streets, follow the flood story, share a link to a moment, try a sea 0.8 m higher, find your building, see where the model is unsure, and building heights from the LiDAR.",
  ] },
];

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = s => { const [y, m, d] = s.split("-").map(Number); return { y, m, d }; };
function label(c) {
  const a = day(c.date);
  if (!c.to) return `${a.d} ${MON[a.m - 1]} ${a.y}`;
  const b = day(c.to);
  return a.m === b.m ? `${a.d}–${b.d} ${MON[b.m - 1]} ${b.y}` : `${a.d} ${MON[a.m - 1]} – ${b.d} ${MON[b.m - 1]} ${b.y}`;
}

// The build's date and short commit, put in by vite.config.js (`__BUILD__`).
/* global __BUILD__ */
const BUILD = typeof __BUILD__ !== "undefined" ? __BUILD__ : null;

export function drawChanges() {
  const list = document.getElementById("changesList");
  if (list) {
    for (const c of CHANGES) {
      const li = document.createElement("li"), t = document.createElement("time"), ul = document.createElement("ul");
      t.dateTime = c.date; t.textContent = label(c);
      for (const s of c.items) { const i = document.createElement("li"); i.textContent = s; ul.append(i); }
      li.append(t, ul); list.append(li);
    }
  }
  const v = document.getElementById("version");
  if (v && BUILD) v.textContent = `Version ${BUILD.date} · ${BUILD.commit}${BUILD.dirty ? " with changes not yet committed" : ""}${BUILD.dev ? " (development server)" : ""}`;
}

export { CHANGES };
