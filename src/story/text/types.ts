/**
 * Dialogue data format. Every file in this folder is text only: no logic, nothing but
 * type imports. Edit or translate here without touching the quest code.
 *
 * A Line is [who, text].
 *
 * who
 * - an id from src/data/cast.ts (CAST or RECRUITS), or an extra from ../cast.ts
 * - 'you'       the player's own character
 * - ''          narrator (avoid: the story is told by people, not by captions)
 * - 'uncle'     Uncle Raju before the player knows his name
 * - 'stranger'  Coach Rahim before he introduces himself
 * - '@mate'     a line from the player's first starting teammate. The text is then a key
 *               into MATE (matches.ts), which holds one line per recruit.
 *
 * text tokens
 * - {name}   the player's name        - {team}   the team name
 * - {level}  the player's level       - {req}    level a skill needs
 * - {goal}   score a challenge needs  - {score}  score the player just got
 * - {a} {b}  the first two recruits   - {skill}  a skill move's name
 * - {n}      a count                  - {list}   a list built by the quest code
 *
 * House style: one box is two sentences at most and fits a phone. English with light
 * Malay slang. The player is never "he" or "she": use {name}, "adik", "budak", "boss".
 */
export type Line = readonly [who: string, text: string];
export type Script = readonly Line[];
