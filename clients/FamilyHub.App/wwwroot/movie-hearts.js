// The hearts of the family for a film or a series: one to five from each person, kept on the server (music_web/movie/movie_trakt.py).
import { serverError, text as t } from "./strings.js";

export function createHearts(ctx, item, signal) {
    const episode = item.Type === "Episode", id = episode ? item.SeriesId : item.Id;
    let title;
    /** Hearts belong to the title's number in the outside catalogues. False for a title without one, nothing when it is not known yet. */
    async function find() {
        const numbers = whole => {
            const {ProviderIds: ids = {}} = whole, imdb = String(ids.Imdb ?? ids.IMDb ?? ""), tmdb = String(ids.Tmdb ?? ids.TMDb ?? "");
            const known = [/^tt\d{1,10}$/.test(imdb) ? imdb : "", /^[1-9]\d{0,9}$/.test(tmdb) ? tmdb : ""];
            return known.some(Boolean) && [episode ? "tv" : "movie", ...known];
        };
        // Everyone rates the series, not one episode of it.
        title ||= !episode && numbers(item);
        if (title || !id) return title;
        const whole = await ctx.searchLibrary("Items/" + id, {userId: ctx.session.user}, undefined, signal).catch(() => null);
        if (whole) title = numbers(whole);
        return whole ? title : undefined;
    }
    const ask = async (method, ...args) => ctx.boundedCall(signal, method, ...title, ...args).catch(() => null);
    return {
        /** What everybody gave. False when this title cannot have hearts, nothing when no answer came. */
        async read() {
            const known = await find();
            if (!known) return known;
            const reply = await ask("MovieRatings");
            return Array.isArray(reply?.family) ? reply.family : undefined;
        },
        async give(hearts) {
            const reply = await ask("MovieRate", hearts);
            if (!Array.isArray(reply?.family)) return {problem: serverError(reply, t("Your hearts were not saved. Try again."))};
            ctx.showNewRatings(id);
            return {family: reply.family};
        }
    };
}
