/**
 * Chapter 1, the main line: "No Team, No Game".
 * Intro, the humiliation, the mentor, the team, the night before, the final, both endings.
 * The three ladder matches live in matches.ts.
 */
import type { Script } from './types';

export const MAIN = {
  /** Plays by itself the first time the player stands outside the house. */
  intro: [
    ['mak', '{name}! Shoes on properly. Those are not slippers.'],
    ['mak', 'All week you kick that ball at my kitchen wall. The wall is tired, go play with people.'],
    ['you', "The court's always full, Mak. Nobody picks me."],
    ['mak', "Then don't wait to be picked. Football is how people say hello in this taman."],
    ['mak', 'Gelanggang Taman, straight up the road. And balik sebelum Maghrib, you hear?'],
    ['you', 'Yes, Mak.'],
    ['mak', 'Go, go. And come home with both shoes this time.'],
  ],

  /** Faris, on the kampung court. The line the whole chapter answers. */
  court: [
    ['you', 'Hey. Can I join? Just one game.'],
    ['jet', 'Hahaha! Faris, look. The one who plays with the kitchen wall!'],
    ['faris', "Join? This court is Geng Besi's from four o'clock until we get bored."],
    ['faris', "Where's your team, adik? Show me your three."],
    ['you', "It's... just me."],
    ['faris', 'Just you. No team, no game. That is the rule on every street court there is.'],
    ['keong', 'Off.'],
    ['jet', 'Go back to your wall lah! The wall never says no. Hahaha!'],
    ['faris', 'Come back when somebody is willing to stand next to you.'],
    ['uncle', 'Oi, budak! Over here. Before your ears catch fire.'],
  ],

  /** Uncle Raju takes an interest. */
  mentor: [
    ['uncle', 'Sit. Teh tarik, on the house. Humiliation makes people thirsty.'],
    ['you', 'You saw all that?'],
    ['raju', 'Uncle Raju sees everything from here. Only good thing about a bad knee: you learn to watch.'],
    ['raju', 'That Faris is good. And he is right about one thing: no team, no game.'],
    ['raju', 'Football is like teh tarik. One glass alone is just hot tea, you need two hands to pull it.'],
    ['you', 'So where do I find a team?'],
    ['raju', 'Four kids in this taman are wasting themselves playing alone. Get two beside you and you have a three.'],
    ['raju', 'Adi, north side of the court. Fast, and loud about it.'],
    ['raju', 'Mei Ling, in the park. She only respects a good touch.'],
    ['raju', 'Danial, at the park gate. Big fellow, always with his little sister.'],
    ['raju', 'And Kavi, up by the school field, kicking holes in the fence.'],
    ['raju', "They won't come for free, nobody good does. Go and earn them."],
    ['you', 'Why are you helping me?'],
    ['raju', 'Thirty years ago I wore the state jersey, number eleven. I know a player before the player does.'],
    ['raju', 'The tea is free. You pay me by coming back with a team.'],
  ],

  /** Back at the stall with two teammates. {a} and {b} are their names. */
  team: [
    ['raju', 'So. You left here alone, and you come back with {a} and {b}.'],
    ['raju', "That's a three, and a three is a team. What do they call you?"],
    ['you', '...{team}?'],
    ['raju', '{team}. Plain, like roti kosong. Good. Roti kosong never let anybody down.'],
    ['raju', "Now listen. Faris won't play nobodies. So stop being nobodies."],
    ['raju', 'Three games. The flat kids on their rooftop, then us old men, then the school first team.'],
    ['raju', 'Win those and the whole taman will be talking. Faris cannot hide in his cage from that.'],
    ['raju', 'Start with Amin at Flat Seri Bayu. Be kind. Those kids have more heart than plan.'],
  ],

  /** The last glass before the final. */
  pep: [
    ['raju', 'Sit. Last glass before the big one. This one I pulled properly.'],
    ['raju', 'You know why I stopped playing? State final, ten minutes left.'],
    ['raju', 'My knee went one way and I went the other.'],
    ['raju', "I never found out how good I could have been. That's the part that still itches, not the knee."],
    ['raju', 'Faris has the same itch. He is terrified of being ordinary, so he keeps a cage, a crew and a rule.'],
    ['raju', 'You were already a nobody, with nothing left to be scared of. That is your advantage.'],
    ['you', 'What if we lose?'],
    ['raju', 'Then you lose with a team beside you and the whole taman watching. Not long ago you would have paid for that.'],
    ['raju', 'Gelanggang Besi, under the flyover, this evening. Go, before I get emotional and charge you for the tea.'],
  ],

  /** Faris at his own gate. Ends on a choice: play now or not yet. */
  finalOffer: [
    ['faris', 'So it is true. The wall kid found a team.'],
    ['jet', 'Hahaha! ...Eh. Why is nobody else laughing?'],
    ['faris', 'Budak Flat. The uncles. The school boys. You think that makes you somebody?'],
    ['you', 'No team, no game. Your rule. I have a team.'],
    ['faris', '...Then you get a game. Our cage, first to five.'],
    ['keong', 'No mercy.'],
    ['faris', 'And when it is over, everyone goes back to knowing exactly who you are.'],
  ],
  finalLater: [['faris', 'Take your time. The cage is not going anywhere, and neither are we.']],
  /** Coming back to Faris after a "not yet" or a loss: straight to the choice. */
  finalAgain: [['faris', 'Back again? Same cage, same rule. First to five.']],

  /** A heavy loss in the final. The way back is always open. */
  finalLose: [
    ['faris', "That's all? I did not even sweat."],
    ['raju', 'Oi. Head up. You took a beating and nobody walked off. I counted. That is already a team.'],
    ['raju', 'He is quick, but he always cuts to his right. Watch his hips, not the ball.'],
    ['@mate', 'loss'],
    ['raju', 'The cage is still there. So are you. Go again.'],
  ],
  /** The second heavy loss. (A third one earns the respect ending.) */
  finalLoseAgain: [
    ['faris', 'Again? You must like the view from the floor.'],
    ['raju', 'Closer. I saw it, even if the score did not. He is getting angry, and angry players make mistakes.'],
    ['@mate', 'loss'],
    ['raju', 'Keong steps up too early and leaves his left side open. One more time.'],
  ],
  finalForfeit: [['faris', 'Leaving early? The gate works both ways. Come back when you can finish a game.']],

  /** Ending A: the player beat Geng Besi. Faris says the name for the first time. */
  endingWin: [
    ['jet', '...Ha. Ha? I do not feel like laughing.'],
    ['keong', 'Good game.'],
    ['jet', 'HE TALKS? Hahaha! Okay, now I am laughing!'],
    ['faris', 'Nobody beats us in this cage. Nobody.'],
    ['faris', '...Who taught you to play like that?'],
    ['you', 'A wall. Then an uncle with a bad knee. Then these two.'],
    ['@mate', 'finalWin'],
    ['faris', "Hmph. The court is yours on Saturdays. Tuesdays too. Don't make it weird."],
    ['faris', '{name}. Next time, I win.'],
    ['stranger', '{name}, is it? I wrote that name down three matches ago.'],
    ['rahim', 'Rahim. I scout for Akademi Tunas Bintang. I came to watch the school team, and I stayed for you.'],
    ['rahim', 'Trials are next month. I promise nothing, I am only telling you to come.'],
    ['you', 'Can my team come too?'],
    ['rahim', 'Bring them. I have more than one page in this notebook.'],
    ['raju', 'Thirty years I waited to see that invitation land in this taman. Worth closing the stall for.'],
    ['raju', 'Go home, {name}. Maghrib is coming, and your mother scares me more than Faris does.'],
  ],

  /**
   * Ending B: lost the final, but earned respect. It opens one of two ways and then
   * continues with endingRespect.
   */
  /** ...by running Geng Besi close. */
  endingRespectClose: [
    ['faris', 'We win. Like always.'],
    ['jet', 'Hahaha! ...Faris, you are breathing very hard for "like always".'],
    ['faris', 'Quiet, Jet.'],
    ['faris', '...You made me work. Nobody makes me work in this cage.'],
  ],
  /** ...by coming back a third time after two beatings. */
  endingRespectGrit: [
    ['faris', 'We win. Again.'],
    ['jet', 'Hahaha! ...Faris, that is three times now. Nobody comes back three times.'],
    ['faris', '...I know, Jet. I counted too.'],
    ['faris', 'You do not know how to stay down. I hate that, and I respect it.'],
  ],
  endingRespect: [
    ['@mate', 'finalRespect'],
    ['faris', 'You have a team, so you get a game. The court is open to you, that is the rule.'],
    ['faris', '{name}. Rematch whenever you want. I will still win.'],
    ['stranger', '{name}. I wrote that name down three matches ago.'],
    ['rahim', 'Rahim. I scout for Akademi Tunas Bintang.'],
    ['rahim', 'I do not scout scorelines. I scout what a player does when the game turns.'],
    ['rahim', 'Trials are next month. Come. Bring your team.'],
    ['raju', 'You lost, and you still walk away with the whole taman. I never managed that, and I won.'],
    ['raju', 'Go home, {name}. Maghrib is coming, and your mother scares me more than Faris does.'],
  ],

  /* After the chapter: Faris at the cage, open for rematches. */
  rematchOffer: [['faris', '{name}. Still chasing that win? Good. I would think less of you otherwise.']],
  rematchOfferBeaten: [['faris', '{name}. Come to defend your Saturdays? I want them back.']],
  rematchLater: [['faris', 'Anytime. I am always here. ...That is sort of the problem.']],
  /** The first win over Geng Besi after the respect ending. */
  rematchFirstWin: [
    ['faris', '...Fine. One each. Do not tell Jet I am keeping count.'],
    ['jet', 'Hahaha! I am ALSO keeping count!'],
  ],
  rematchWin: [['faris', 'Again. You are getting annoying, {name}. ...Same time next week.']],
  rematchLose: [['faris', 'There. Balance is restored. ...Good game, {name}.']],
} satisfies Record<string, Script>;
