// Public connection settings. The publishable key is designed to ship in
// browser code; it only allows what the project's policies allow.
export const network = {
  supabaseUrl: 'https://abeqdmurddrkrqbnfylb.supabase.co',
  supabasePublishableKey: 'sb_publishable_8WUpbX-clRvdKgset72mkQ_C_NFL5E8',
  maxPlayers: 8,
  minPlayers: 2,
  /** How long a phone waits for the host before calling a room code invalid. */
  joinTimeoutMs: 4000,
};
