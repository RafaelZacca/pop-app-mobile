// Checks that a recognition success response is a song before it is shown. Keep this
// module free of imports: it is unit-tested directly with Node's type stripping
// (see SongResponse.Helper.test.mjs). The type-only import below is erased.
import type SongModel from '../../models/Song.Model';

/**
 * True when value is a song SongPage can show: an object (not an array) with non-blank
 * text name and artistName, whose recommendedSongs, when present and not null, is a list
 * of objects. The id is not checked because the API does not send one, and neither is
 * the image, because Recommendations already handles a missing image URL.
 */
export function isRecognizedSong(value: unknown): value is SongModel {
    if (!isPlainObject(value)) {
        return false;
    }
    if (!isNonBlankText(value.name) || !isNonBlankText(value.artistName)) {
        return false;
    }
    const recommendedSongs = value.recommendedSongs;
    if (recommendedSongs === undefined || recommendedSongs === null) {
        return true;
    }
    return Array.isArray(recommendedSongs) && recommendedSongs.every(isPlainObject);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonBlankText(value: unknown): boolean {
    return typeof value === 'string' && value.trim() !== '';
}
