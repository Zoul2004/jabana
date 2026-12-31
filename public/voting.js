export const CHOICES = ['kick', 'keep', 'neutral', 'skip'];

export const eligibleVoters = (members, { targetId, participants, startedAt }) =>
  members.filter(m => m.id !== targetId && !participants.includes(m.id) && m.joinedAt <= startedAt);

// votes: Map<userId, choice>. Returns the outcome only, never counts or voters.
export function evaluate(votes, eligible) {
  const cast = eligible.map(m => votes.get(m.id)).filter(c => CHOICES.includes(c));
  if (!eligible.length || cast.length * 2 < eligible.length) return 'no-quorum';
  const counted = cast.filter(c => c !== 'skip');
  const kicks = counted.filter(c => c === 'kick').length;
  return counted.length && kicks * 100 >= counted.length * 66 ? 'kick' : 'keep';
}
