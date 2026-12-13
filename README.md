# Krida

A private streaming site for a few friends. Each person has a password-protected profile. Search any movie, show or
anime, press Play, and it streams in the browser from a TorBox account. Or watch together in a party with synced
playback, a shared queue, chat and reactions.

- **Frontend:** Vite, React 19, TypeScript, Tailwind v4.
- **Backend:** Convex for what has to sync (profiles, libraries, parties, the stream pipeline), Vercel functions for
  public catalog data.
- **Sources and data:** AIOStreams and TorBox for streams, Cinemeta and Kitsu for metadata, TMDB and MDBList for
  discovery and ratings, Simkl for watch history.

## Downloads

[Krida Releases](https://github.com/kausthubh-coder/krida/releases) has the Android phone APK, Windows installer,
Mac disk image and native Samsung TV package. Install the current phone or desktop build once to switch to
this update feed. The [Samsung TV package](tizen-native/README.md#updates) needs Samsung signing for your TV.

## Run it locally

```sh
npm install
npx convex dev            # backend on your dev deployment; writes .env.local
npm run doctor            # checks dependencies, .env.local and the port
PORT=5174 npm run dev     # http://localhost:5174
```

`npm test` runs the unit and backend tests. `npm run check` runs everything CI runs.

## Docs

- [AGENTS.md](AGENTS.md): the map of the code, commands and rules. Start here, whether you're a person or an agent.
- [docs/architecture.md](docs/architecture.md): what runs where and how a stream starts.
- [docs/product-feel.md](docs/product-feel.md): who it's for and how it should feel.
- [docs/ops.md](docs/ops.md): deploys, secrets and production commands.
