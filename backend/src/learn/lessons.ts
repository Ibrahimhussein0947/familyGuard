/**
 * The built-in lesson set for grades 5 to 8: the topics the tutor is guided by, and a question bank so practice works with no AI key.
 * It is a general starting set written for this app, not a copy of the official curriculum or textbooks: a teacher should review it.
 */
export const GRADES = [5, 6, 7, 8] as const; // the grades with built-in topics and questions
/** Staff can add material for any school grade; a grade outside the built-in ones opens to children once it has some. */
export const ALL_GRADES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;
/** Every school has these; they have built-in topics for the built-in grades. */
export const CORE_SUBJECTS = ['math', 'english', 'science'] as const;
/** The separate sciences open to children only once staff have approved material or questions for them. */
export const SUBJECTS = [...CORE_SUBJECTS, 'physics', 'chemistry', 'biology'] as const;
export type Subject = (typeof SUBJECTS)[number];
export const SUBJECT_NAMES: Record<Subject, string> = { math: 'Math', english: 'English', science: 'General Science', physics: 'Physics', chemistry: 'Chemistry', biology: 'Biology' };
export const PRACTICE_QUESTIONS = 5;

export const TOPICS: Record<number, Partial<Record<Subject, string[]>>> = {
  5: { math: ['Multiplication and division', 'Fractions', 'Decimals', 'Perimeter and area'], english: ['Nouns and verbs', 'Simple tenses', 'Opposites', 'Reading'], science: ['Plants', 'Animals', 'The human body', 'Water'] },
  6: { math: ['Fractions and decimals', 'Percentages', 'Ratios', 'Angles'], english: ['Past and future tense', 'Adjectives and adverbs', 'Prepositions', 'Reading'], science: ['Cells', 'Matter', 'Weather', 'Energy'] },
  7: { math: ['Integers', 'Simple equations', 'Percentages', 'Triangles'], english: ['Present perfect', 'Comparatives', 'Conjunctions', 'Writing'], science: ['Digestion', 'Elements and mixtures', 'Force and motion', 'Ecosystems'] },
  8: { math: ['Linear equations', 'Powers and roots', 'Circles', 'Probability'], english: ['Passive voice', 'Conditionals', 'Reported speech', 'Writing'], science: ['Atoms', 'Electricity', 'Reproduction in plants', 'The solar system'] },
};

/** [question, right answer, three wrong answers, why] */
type Item = [string, string, [string, string, string], string];
export interface Question { text: string; options: string[]; answer: number; why: string }

const BANK: Record<number, { english: Item[]; science: Item[] }> = {
  5: {
    english: [
      ['Which word is a noun?', 'school', ['run', 'quickly', 'blue'], 'A noun names a person, place or thing.'],
      ['Which word is a verb?', 'jump', ['table', 'happy', 'slowly'], 'A verb shows an action.'],
      ['What is the opposite of "early"?', 'late', ['soon', 'fast', 'first'], '"Late" means after the expected time.'],
      ['Choose the right word: She ___ to school every day.', 'walks', ['walk', 'walking', 'walked yesterday'], 'With he or she in the present, the verb takes -s.'],
      ['What is the past tense of "go"?', 'went', ['goed', 'gone to', 'going'], '"Go" is irregular: go, went, gone.'],
      ['What is the plural of "child"?', 'children', ['childs', 'childes', 'childrens'], '"Child" has an irregular plural.'],
    ],
    science: [
      ['Which part of a plant takes water from the soil?', 'Roots', ['Leaves', 'Flowers', 'Fruit'], 'Roots absorb water and hold the plant.'],
      ['What do plants make their food with?', 'Sunlight, water and carbon dioxide', ['Soil only', 'Oxygen only', 'Salt and sand'], 'This is called photosynthesis.'],
      ['Which organ pumps blood?', 'Heart', ['Lungs', 'Stomach', 'Brain'], 'The heart pushes blood around the body.'],
      ['At what temperature does pure water boil at sea level?', '100 °C', ['50 °C', '0 °C', '200 °C'], 'Water boils at 100 °C at sea level, and lower in high places.'],
      ['Which animal is a mammal?', 'Goat', ['Frog', 'Fish', 'Snake'], 'Mammals feed their young with milk.'],
      ['What do we breathe in that our body needs?', 'Oxygen', ['Carbon dioxide', 'Smoke', 'Hydrogen'], 'Our cells use oxygen to release energy.'],
    ],
  },
  6: {
    english: [
      ['Choose the right word: Yesterday we ___ football.', 'played', ['play', 'plays', 'will play'], '"Yesterday" needs the past tense.'],
      ['Which word is an adjective?', 'beautiful', ['sing', 'softly', 'under'], 'An adjective describes a noun.'],
      ['Which word is an adverb?', 'quickly', ['quick', 'house', 'eat'], 'An adverb describes how something is done.'],
      ['The book is ___ the table.', 'on', ['at to', 'of', 'into of'], '"On" shows something is resting on a surface.'],
      ['Tomorrow I ___ my grandmother.', 'will visit', ['visited', 'visits', 'visiting'], '"Will" shows the future.'],
      ['Which sentence is correct?', 'They are reading.', ['They is reading.', 'They am reading.', 'They reading are.'], '"They" goes with "are".'],
    ],
    science: [
      ['What is the basic unit of living things?', 'Cell', ['Atom', 'Organ', 'Tissue paper'], 'All living things are made of cells.'],
      ['Which is a gas?', 'Steam', ['Ice', 'Stone', 'Milk'], 'Steam is water as a gas.'],
      ['Changing from liquid to gas is called', 'evaporation', ['condensation', 'freezing', 'melting'], 'Heat turns liquid into gas.'],
      ['Which instrument measures temperature?', 'Thermometer', ['Ruler', 'Balance', 'Compass'], 'A thermometer measures how hot something is.'],
      ['Which is a renewable source of energy?', 'Sunlight', ['Coal', 'Petrol', 'Diesel'], 'Sunlight does not run out.'],
      ['Clouds are made of', 'tiny drops of water or ice', ['smoke', 'dust only', 'cotton'], 'Water vapour cools and forms tiny drops.'],
    ],
  },
  7: {
    english: [
      ['I ___ this film already.', 'have seen', ['see', 'seeing', 'has saw'], 'Present perfect: have + past participle.'],
      ['Abebe is ___ than his brother.', 'taller', ['tall', 'tallest', 'more tall'], 'Short adjectives add -er to compare two things.'],
      ['This is the ___ day of the year.', 'hottest', ['hotter', 'hot', 'most hot'], '"The" with -est compares more than two.'],
      ['I stayed at home ___ it was raining.', 'because', ['but', 'or', 'unless'], '"Because" gives a reason.'],
      ['He is poor ___ happy.', 'but', ['because', 'so', 'or'], '"But" joins contrasting ideas.'],
      ['She has lived here ___ 2020.', 'since', ['for', 'from to', 'during'], '"Since" goes with a starting point in time.'],
    ],
    science: [
      ['Where does most food absorption happen?', 'Small intestine', ['Mouth', 'Large intestine', 'Oesophagus'], 'The small intestine has a large surface to absorb food.'],
      ['Which is an element?', 'Iron', ['Water', 'Salt', 'Air'], 'An element has only one kind of atom.'],
      ['Salty water is a', 'mixture', ['element', 'metal', 'gas'], 'The salt and water can be separated again.'],
      ['A push or a pull is called a', 'force', ['mass', 'speed', 'heat'], 'Forces change motion or shape.'],
      ['Speed is', 'distance divided by time', ['time divided by distance', 'mass times time', 'distance times time'], 'For example, 100 m in 20 s is 5 m/s.'],
      ['In a food chain, green plants are', 'producers', ['consumers', 'decomposers', 'predators'], 'Plants produce food from sunlight.'],
    ],
  },
  8: {
    english: [
      ['Choose the passive: "The boy broke the cup."', 'The cup was broken by the boy.', ['The cup broke the boy.', 'The boy was broken by the cup.', 'The cup is breaking.'], 'Passive: was + past participle.'],
      ['If it rains, we ___ inside.', 'will stay', ['stayed', 'would stayed', 'stays'], 'A likely condition uses "will" in the result.'],
      ['If I were rich, I ___ a school.', 'would build', ['will build', 'build', 'am building'], 'An imaginary condition uses "would".'],
      ['He said, "I am tired." He said that he ___ tired.', 'was', ['is being', 'were', 'be'], 'Reported speech usually moves one tense back.'],
      ['Letters ___ every morning.', 'are delivered', ['delivers', 'are delivering', 'is delivered'], 'Plural passive: are + past participle.'],
      ['Which sentence is formal enough for a letter?', 'I would be grateful for your reply.', ['Reply me fast.', 'Hey, write back!', 'You reply now.'], 'Formal letters use polite phrases.'],
    ],
    science: [
      ['Which particle has a negative charge?', 'Electron', ['Proton', 'Neutron', 'Nucleus'], 'Electrons are negative and move around the nucleus.'],
      ['The unit of electric current is the', 'ampere', ['volt', 'ohm', 'watt'], 'Current is measured in amperes.'],
      ['Which material conducts electricity best?', 'Copper', ['Wood', 'Rubber', 'Glass'], 'Copper lets electrons move easily.'],
      ['Moving pollen to the stigma is called', 'pollination', ['germination', 'respiration', 'digestion'], 'Pollination comes before fertilisation.'],
      ['Which planet is closest to the Sun?', 'Mercury', ['Venus', 'Earth', 'Mars'], 'Mercury is first from the Sun.'],
      ['The Earth goes once around the Sun in about', 'one year', ['one day', 'one month', 'one week'], 'One orbit takes about 365 days.'],
    ],
  },
};

type Rand = () => number;
export function shuffle<T>(list: T[], rand: Rand): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function choice(text: string, right: string, wrong: string[], why: string, rand: Rand): Question {
  const options = shuffle([right, ...wrong], rand);
  return { text, options, answer: options.indexOf(right), why };
}

/** Math is calculated, so the right answer is always right. */
function math(grade: number, rand: Rand): Question {
  const n = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
  const num = (text: string, value: number, why: string) => {
    const step = Math.max(1, Math.round(Math.abs(value) / 10));
    return choice(text, String(value), [String(value + step), String(value - step), String(value + 2 * step)], why, rand);
  };
  const kind = n(0, 1);
  if (grade === 5) {
    if (kind === 0) { const a = n(6, 25), b = n(3, 9); return num(`${a} × ${b} = ?`, a * b, `${a} added ${b} times is ${a * b}.`); }
    const w = n(3, 15), h = n(3, 15); return num(`A rectangle is ${w} m by ${h} m. What is its area in m²?`, w * h, 'Area is length times width.');
  }
  if (grade === 6) {
    if (kind === 0) { const p = [10, 20, 25, 50][n(0, 3)], base = n(2, 20) * 20; return num(`What is ${p}% of ${base}?`, (p * base) / 100, `${p}% means ${p} out of every 100.`); }
    const a = n(20, 80), b = n(20, 80); return num(`Two angles of a triangle are ${a}° and ${b}°. What is the third?`, 180 - a - b, 'The angles of a triangle add up to 180°.');
  }
  if (grade === 7) {
    if (kind === 0) { const x = n(3, 15), a = n(2, 9), b = n(1, 20); return num(`If ${a}x + ${b} = ${a * x + b}, what is x?`, x, `Take away ${b}, then divide by ${a}.`); }
    const a = n(-20, -2), b = n(2, 30); return num(`(${a}) + ${b} = ?`, a + b, 'Start at the first number and move right on the number line.');
  }
  if (kind === 0) { const x = n(2, 12), a = n(5, 9), c = n(2, 4), b = n(1, 15); return num(`If ${a}x − ${b} = ${c}x + ${(a - c) * x - b}, what is x?`, x, 'Move the x terms to one side and the numbers to the other.'); }
  const a = n(2, 6), b = n(2, 4); return num(`What is ${a} to the power ${b + 1}?`, a ** (b + 1), `Multiply ${a} by itself ${b + 1} times.`);
}

export function bankQuestions(grade: number, subject: Subject, rand: Rand = Math.random): Question[] {
  if (subject === 'math') return Array.from({ length: PRACTICE_QUESTIONS }, () => math(grade, rand));
  if (subject !== 'english' && subject !== 'science') return []; // no built-in set: only approved or AI-written questions
  return shuffle(BANK[grade][subject], rand).slice(0, PRACTICE_QUESTIONS).map(([text, right, wrong, why]) => choice(text, right, wrong, why, rand));
}
