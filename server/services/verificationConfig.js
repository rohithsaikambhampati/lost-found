export const VERIFICATION_RULES = {
  maxAttempts: 3,
  cooldownSeconds: 60,
  maxAnswerLength: 300,
  highConfidenceThreshold: 0.8,
  mediumConfidenceThreshold: 0.4,
  sensitiveCategories: ['id_card', 'phone', 'laptop', 'wallet'],
  allowedLabelsForVerification: ['high', 'medium'],
};
