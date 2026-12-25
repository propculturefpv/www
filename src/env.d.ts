type Runtime = import("@astrojs/cloudflare").Runtime<Env>;

declare namespace App {
	interface Locals extends Runtime {}
}

/**
 * `window.pc`: the Find The Signal receiver, declared here because four
 * separate client scripts report finds to it.
 *
 * Optional, and every caller uses `?.`, because the inline stub in
 * `SignalHunt.astro` is what creates it and a page that somehow renders
 * without that component should drop the beacon rather than throw in a
 * footer click handler.
 *
 * `signal`, `listen` and `forget` are the console surface and are typed here
 * for the same reason: so a rename in the component breaks the build rather
 * than breaking an egg nobody is watching.
 */
interface Window {
	pc?: {
		found(id: string): void;
		queue?: string[];
		signal?(): void;
		listen?(): string;
		forget?(): string;
	};
}
