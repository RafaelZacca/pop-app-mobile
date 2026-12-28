import { apiPost } from "../supports/helpers/ApiConnection.Helper";
import SongModel from "../models/Song.Model";
import RecognitionModel from "../models/Recognition.Model";

export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';

export default function sendMusicAndRecognizeSong(recognition: RecognitionModel, idempotencyKey: string, abortSignal: AbortSignal): Promise<SongModel> {
    return apiPost<SongModel>('/recognitions', recognition, abortSignal, undefined, { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey });
}
