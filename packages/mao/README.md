# mao

Discord app for the mangowm server.

- `/preview url:<link>` posts a docs section as an image.
- A message that contains a docs link gets the same image automatically.
- A new member gets a welcome card in the welcome channel.
- A server boost gets a thanks card in the boost channel.
- Messages and reactions earn XP. A level-up card posts in the channel where it happened, or in `LEVEL_CHANNEL_ID` when set.
- Level-ups also grant the highest tier role: Bud (20), Sprout (40), Sapling (60), Lofty (80), Canopy (100).
- `/leaderboard [user]` renders the top 10 and a member's rank as a card.
- GitHub feed activities: push, pull request, issue, discussion and release.
- `POST /send` posts validated embeds and up to 10 file attachments (20 MiB each, within Discord's 25 MiB request limit) to a channel.
- `PATCH /messages` edits an embed message the bot sent.
- `POST /levels/import` and `GET /levels/export` move XP in and out as `user_id,xp` CSV.
- `POST /roles/panel` posts an embed with buttons or a select menu that add, remove or swap server roles.
- `PATCH /roles/panel` updates an existing role panel and its components.
- `GET /builder` opens an interactive embed and role panel builder with a live preview and multi-file attachments.
