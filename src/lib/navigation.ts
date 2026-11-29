/**
 * Browser history for the open document and attachment. The location is
 * `?doc=<id>[&att=<id>]` under the app's base URL, mirrored in `history.state`.
 */

export interface Location {
	doc?: string;
	att?: string;
}

export function readLocation(): Location {
	const params = new URLSearchParams(window.location.search);
	return { doc: params.get("doc") ?? undefined, att: params.get("att") ?? undefined };
}

export function readHistoryState(state: unknown): Location | null {
	if (state && typeof state === "object" && "mdp" in state) {
		const { doc, att } = state as Location;
		return { doc, att };
	}
	return null;
}

function urlFor(location: Location): string {
	const params = new URLSearchParams();
	if (location.doc) params.set("doc", location.doc);
	if (location.att) params.set("att", location.att);
	const query = params.toString();
	return import.meta.env.BASE_URL + (query ? `?${query}` : "");
}

export function writeLocation(location: Location, mode: "push" | "replace") {
	const state = { mdp: true, ...location };
	try {
		if (mode === "push") history.pushState(state, "", urlFor(location));
		else history.replaceState(state, "", urlFor(location));
	} catch {
		// History unavailable (sandboxed frame): navigation just won't be recorded.
	}
}

export function sameLocation(a: Location, b: Location): boolean {
	return a.doc === b.doc && a.att === b.att;
}

let current: Location = {};

/** The location last written or applied by the app. */
export function currentLocation(): Location {
	return current;
}

export function setCurrentLocation(location: Location) {
	current = location;
}
