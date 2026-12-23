"""Word banks for Mood Mixes: the words a generated AudioMuse text-search query is made of, and the rules that keep a query
from contradicting itself. Banks are plain lists: add a word and it is used. Repeats inside a bank are dropped on load.

A query is 2 to 4 words that combine a feel (a Mood or Energy word), a genre, an instrument and, sometimes, a voice
("energetic rock guitar", "calm piano instrumental"): that is what AudioMuse's text search recognises best (genre and instrument
strongly, mood less so). Only the Mood, Energy and Instrument banks below feed that grammar; the others are kept for later."""
from __future__ import annotations

from typing import Dict, List


def _bank(text: str) -> List[str]:
    return list(dict.fromkeys(w.strip() for w in text.replace("\n", " ").split(",") if w.strip()))


BANKS: Dict[str, List[str]] = {
    "Mood": _bank("""calm, euphoric, joyful, playful, hopeful, triumphant, tender, romantic, nostalgic, wistful, bittersweet, melancholic, lonely, brooding, tense,
        eerie, dark, defiant, aggressive, rebellious, serene, dreamy, cathartic, intimate, uplifting, haunting, hypnotic, sensual, seductive, ominous,
        mysterious, ethereal, contemplative, introspective, anxious, unsettling, yearning, passionate, carefree, whimsical, solemn, mournful, sinister,
        peaceful, meditative, spiritual, vulnerable, empowering, heartbroken, ecstatic, alienated, warm-hearted, mischievous, resigned"""),
    "Energy": _bank("""slow, laid-back, relaxed, mid-tempo, steady, groovy, driving, upbeat, fast, frantic, building, explosive, chaotic, brutal, relentless,
        pulsating, propulsive, restrained, subdued, energetic, high-octane, danceable, bouncy, stomping, pounding, thumping, rolling, lurching, flowing,
        swinging, shuffling, syncopated, chugging, galloping, soaring, simmering, escalating, hard-hitting, forceful, weightless, languid, plodding,
        urgent, frenetic, intense, rhythmic, hypnotic"""),
    "Texture": _bank("""warm, lo-fi, hazy, shimmering, glossy, lush, sparse, minimal, atmospheric, reverb-soaked, gritty, raw, distorted, polished, analog,
        cavernous, layered, velvety, muted, crystalline, fuzzy, grainy, ethereal, airy, spacious, dense, saturated, metallic, dusty, muffled, crisp,
        clean, rough, abrasive, washed-out, immersive, dreamy, psychedelic, swirling, organic, mechanical, punchy, dry, echoing, murky, translucent,
        delicate, brittle, textured, cinematic, expansive, intimate, enveloping"""),
    "Instrument": _bank("""acoustic guitar, electric guitar, piano, synth pads, strings, brass, saxophone, organ, flute, harp, violin, deep bass, drum machine,
        live drums, 808 beats, synthesizer, arpeggiator, electric piano, Rhodes, Wurlitzer, Hammond organ, cello, viola, double bass, trumpet, trombone,
        French horn, clarinet, oboe, harmonica, banjo, mandolin, ukulele, slide guitar, pedal steel guitar, lap steel, sitar, oud, koto, marimba,
        vibraphone, xylophone, bells, chimes, glockenspiel, percussion, congas, bongos, handclaps, tambourine, shaker, timpani, orchestral percussion,
        sequenced bass, sub-bass, analog synth, modular synth, vocoder"""),
    "Vocal": _bank("""female vocals, male vocals, whispered vocals, soaring vocals, harmonies, choir, rap, spoken word, instrumental, raspy, breathy, soulful,
        powerful, delicate, falsetto, operatic, ethereal, haunting, intimate, emotive, expressive, restrained, aggressive, gritty, distorted, processed,
        robotic, autotuned, pitch-shifted, layered vocals, backing vocals, call-and-response, vocal samples, chopped vocals, melodic rap, rapid-fire rap,
        deep vocals, high-pitched vocals, husky vocals, smooth vocals, mournful vocals, chant-like vocals, gospel vocals, scat singing, a cappella,
        vocoder vocals, whispered singing, conversational vocals, theatrical vocals, raw vocals, reverberant vocals, deadpan vocals"""),
    "Scene": _bank("""late-night drive, rainy day, sunrise, summer afternoon, road trip, workout, focused work, cooking dinner, city walk, winter evening, beach,
        party, sleepless night, long train ride, forest hike, stuck in traffic, smoky club, arena show, dive bar gig, in the garage, campfire,
        concert hall, empty highway, neon-lit streets, rooftop at night, underground warehouse, after-hours party, sunset drive, early morning solitude,
        midnight wandering, crowded dancefloor, quiet café, lonely apartment, summer festival, desert landscape, mountain road, coastal highway,
        autumn afternoon, winter cabin, rainy window, city skyline, underground rave, intimate jazz club, basement rehearsal, open-air festival,
        moonlit beach, stargazing, walking home, last call, train station, airport departure, Sunday morning, long-distance journey,
        driving through the countryside, sitting by the fire, empty streets, backstage, recording studio"""),
    "Rhythm": _bank("""syncopated, swinging, shuffled, straight, offbeat, polyrhythmic, repetitive, hypnotic, broken beat, four-on-the-floor, half-time,
        double-time, stuttering, rolling, marching, tribal, loose, mechanical, swung, irregular"""),
    "Production": _bank("""analog production, digital production, vintage recording, modern production, heavily compressed, spacious mix, saturated recording,
        tape warmth, sample-based, live recording, studio recording, minimal production, maximalist production, cinematic production, retro production,
        electronic production, organic production, experimental production"""),
    "Musical character": _bank("""melodic, dissonant, harmonic, repetitive, minimalist, intricate, improvisational, riff-driven, bass-driven, groove-driven,
        chord-driven, atmospheric, orchestral, progressive, experimental, avant-garde, psychedelic, cinematic, anthemic, understated, flamboyant,
        angular, fluid, hypnotic"""),
}
GENRE_BANK = "Library genre"          # filled from the user's own genres at run time
# Genres used when the library has none with enough tracks (the same short list AudioMuse's own suggestions use).
GENRES = _bank("""rock, pop, hip-hop, electronica, jazz, blues, country, metal, r&b, soul, reggae, punk, folk, classical, latin, funk, disco, gospel, indie,
    alternative, hard rock, progressive rock, house, trap, k-pop, afrobeat, classic rock, ambient, acoustic, experimental, indie pop""")
# Energy words that read as a feel in front of a genre ("fast rock guitar"). The rest of the Energy bank describes the rhythm itself
# (pulsating, lurching, chugging, galloping, ...), which text search does not take as a mood; they stay in the bank but are not used.
FEEL_ENERGY = ["calm", "slow", "laid-back", "relaxed", "subdued", "languid", "mid-tempo", "steady", "groovy", "danceable", "bouncy", "soaring",
               "upbeat", "energetic", "driving", "fast", "urgent", "intense", "frantic", "explosive", "relentless"]
# The voice words a query may end with.
VOICES = ("instrumental", "female vocals", "male vocals", "choir")

# The order words are written in a query: descriptive words first, then the "where and how fast" tail.
HEAD = ("Mood", "Texture", GENRE_BANK, "Instrument")
TAIL = ("Vocal", "Musical character", "Rhythm", "Production", "Energy", "Scene")

# ---- compatibility ----------------------------------------------------------------------------------
BRIGHT = {"euphoric", "joyful", "playful", "hopeful", "triumphant", "carefree", "whimsical", "uplifting", "ecstatic", "warm-hearted", "mischievous",
          "empowering", "bouncy", "danceable", "party", "summer afternoon", "sunrise", "beach", "summer festival", "sunset drive", "crowded dancefloor"}
DARK = {"melancholic", "lonely", "brooding", "tense", "eerie", "dark", "ominous", "anxious", "unsettling", "mournful", "sinister", "heartbroken",
        "alienated", "resigned", "haunting", "solemn", "murky", "brutal", "sleepless night", "lonely apartment", "mournful vocals"}
LOW = {"calm", "slow", "laid-back", "relaxed", "subdued", "restrained", "languid", "plodding", "weightless", "simmering", "serene", "peaceful", "meditative",
       "tender", "half-time", "stargazing", "sleepless night"}
HIGH = {"fast", "frantic", "explosive", "chaotic", "brutal", "relentless", "high-octane", "frenetic", "intense", "pounding", "stomping", "galloping",
        "hard-hitting", "driving", "upbeat", "energetic", "urgent", "propulsive", "escalating", "forceful", "thumping", "double-time", "stuttering",
        "aggressive", "ecstatic", "euphoric", "rebellious", "defiant", "workout", "arena show", "underground rave", "rapid-fire rap"}
# "instrumental" takes no voice with it.
VOICE_WORDS = {"vocoder"}
# A scene limits the Energy word (never the mood): workout takes upbeat, fast or driving; sleepless night takes slow.
SCENE_ENERGY = {
    "workout": {"upbeat", "fast", "driving", "energetic", "high-octane", "pounding"},
    "sleepless night": {"slow", "laid-back", "languid", "subdued"},
    "focused work": {"steady", "mid-tempo", "relaxed", "subdued", "laid-back", "flowing", "rolling"},
    "campfire": {"slow", "laid-back", "relaxed", "steady", "mid-tempo", "subdued"},
    "stargazing": {"slow", "laid-back", "languid", "subdued", "weightless"},
    "quiet café": {"slow", "laid-back", "relaxed", "mid-tempo", "subdued"},
    "Sunday morning": {"slow", "laid-back", "relaxed", "mid-tempo", "steady"},
    "party": {"upbeat", "danceable", "fast", "driving", "bouncy", "energetic", "groovy"},
    "crowded dancefloor": {"upbeat", "danceable", "fast", "driving", "bouncy", "energetic", "groovy", "pulsating"},
    "underground rave": {"fast", "driving", "pounding", "pulsating", "relentless", "high-octane", "thumping"},
}


def compatible(words: Dict[str, str]) -> bool:
    """False when the words (bank -> word) contradict each other."""
    values = [w.casefold() for w in words.values()]
    if len(set(values)) != len(values):
        return False
    have = set(values)
    if have & {w.casefold() for w in BRIGHT} and have & {w.casefold() for w in DARK}:
        return False
    if have & {w.casefold() for w in LOW} and have & {w.casefold() for w in HIGH}:
        return False
    if "instrumental" in have and have & VOICE_WORDS:
        return False
    energy, scene = words.get("Energy"), words.get("Scene")
    if energy and scene and scene in SCENE_ENERGY and energy not in SCENE_ENERGY[scene]:
        return False
    return True


# ---- genre and instrument pairing ----------------------------------------------------------------------
ELECTRONIC_INSTRUMENTS = {"808 beats", "drum machine", "synth pads", "synthesizer", "arpeggiator", "sequenced bass", "sub-bass", "analog synth", "modular synth", "vocoder"}
ACOUSTIC_INSTRUMENTS = {"acoustic guitar", "banjo", "mandolin", "ukulele", "slide guitar", "pedal steel guitar", "lap steel", "sitar", "oud", "koto", "harp", "violin",
                        "viola", "cello", "double bass", "harmonica", "clarinet", "oboe", "French horn", "flute"}
ACOUSTIC_GENRE_WORDS = ("classical", "folk", "country", "bluegrass", "gospel", "acoustic", "blues", "baroque", "opera")
ELECTRONIC_GENRE_WORDS = ("house", "techno", "trance", "dubstep", "electronic", "electronica", "edm", "trap", "synth", "drum and bass", "dance", "hardstyle")


def pairs_ok(genre: str, instrument: str) -> bool:
    """False for a genre and an instrument that do not go together (808 beats under classical, a banjo in techno)."""
    g = (genre or "").casefold()
    if instrument in ELECTRONIC_INSTRUMENTS and any(w in g for w in ACOUSTIC_GENRE_WORDS):
        return False
    return not (instrument in ACOUSTIC_INSTRUMENTS and any(w in g for w in ELECTRONIC_GENRE_WORDS))
