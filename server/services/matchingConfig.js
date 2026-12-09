export const WEIGHTS = {
  attributes: 0.30,
  description: 0.25,
  location: 0.15,
  time: 0.15,
  category: 0.15,
};

export const THRESHOLDS = {
  minMatchScore: 0.35,
  high: 0.75,
  medium: 0.50,
};

export const LABEL_RULES = {
  lowLocationScore: 0,
  lowTimeScore: 0.5,
  genericNote: 'Generic item: needs ownership verification',
};

export const CONFLICT_PENALTY = 0.15;
export const TOP_K_CANDIDATES = 5;
export const TIME_TOLERANCE_HOURS = 24;

export const CATEGORY_COMPATIBILITY = {
  wallet: ['id_card', 'other'],
  id_card: ['wallet', 'other'],
  other: ['wallet', 'id_card'],
  phone: ['earphones'],
  earphones: ['phone'],
  bag: ['laptop'],
  laptop: ['bag'],
  keys: [],
  book: [],
  clothing: [],
};
