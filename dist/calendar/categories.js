export const categories = {
  match: 'Matcher', 'ice-training': 'Isträningar', 'fitness-training': 'Fysträningar',
  training: 'Träningar', cup: 'Cuper', gathering: 'Samlingar', meeting: 'Möten', other: 'Övriga aktiviteter'
};

const rules = [
  ['match', /\b(?:träningsmatch|seriematch|match|game)\b/i],
  ['ice-training', /\b(?:isträning|ispass|hockeyträning)\b/i],
  ['fitness-training', /\b(?:fys(?:träning)?|gym|löpning|off[ -]?ice)\b/i],
  ['training', /\b(?:teknikträning|träning|practice)\b/i],
  ['cup', /\b(?:cup|turnering)\b/i],
  ['gathering', /\b(?:samling|avresa)\b/i],
  ['meeting', /\b(?:lagmöte|föräldramöte|möte|teoripass)\b/i]
];

export function classify(labels, title) {
  for (const value of [...labels, title]) {
    const rule = rules.find(([, pattern]) => pattern.test(value));
    if (rule) return rule[0];
  }
  return /\s\((hemma|borta)\)$/i.test(title) ? 'match' : 'other';
}

