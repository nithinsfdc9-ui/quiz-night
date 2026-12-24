# Quiz Night

A live quiz: you host on one screen, players join on their phones with a PIN.

## Put it online (Render, free plan)

1. Unzip this folder.
2. On github.com, create a new repository. Choose "uploading an existing file" and drag in
   `server.js`, `package.json`, `index.html`, `host.html` and `README.md`. Commit.
3. On render.com, sign up, then choose New > Web Service and connect that repository.
4. Use these settings:
   - Language: Node
   - Build command: `npm install`
   - Start command: `npm start`
   - Instance type: Free
5. Deploy. Render gives you a web address.

## Play

1. Open `your-address/host`, add your questions, and choose "Open the lobby".
2. Share the join link, or have players open `your-address` and enter the PIN.
3. If players are remote, share your screen on a call. Questions also show on their phones.

## After each question

The answer appears with the round winner (the fastest correct answer), then the leaderboard.
The leaderboard has confetti, jokes and a short fanfare on the host screen. Use the
"Party music" button at the top to turn the fanfare off. To change the jokes, edit `party.js`.

## Pictures

- On a question, choose "Add picture", or paste a copied picture into the question box.
- The picture shows with the question on the host screen and on every phone. The question text is optional.
- Pictures are shrunk automatically. Animated GIFs become still pictures.

## Sounds

- On a question, choose "Add sound" and pick a sound file. MP3 works everywhere.
  M4A, WAV, AAC, OGG, OPUS, FLAC, WebM, and MP4 or WhatsApp audio also work in most browsers.
- Limits: 8 MB for each file and 60 MB for the whole quiz. Short MP3 clips load fastest.
- Only the host can play sounds. Press "Play sound" when ready. When it ends, players see the question and options.
- For remote players, share your screen with computer sound turned on.
- "Download backup" includes sounds and pictures.

## Good to know

- The free plan sleeps after 15 minutes without traffic and takes about a minute to wake.
  Open the site a few minutes before you play. The host page keeps it awake after you open the lobby.
- Your questions are saved in the browser you typed them in. Use "Download backup" to move them.
- Games are kept in memory. Redeploying or restarting the server ends a game in progress.
- Anyone who knows the address can host their own game. They cannot control yours.
- When you are finished, delete the service in Render.

## Try it on your computer

Install Node.js 18 or newer, run `npm start` in this folder, and open http://localhost:3000/host.
