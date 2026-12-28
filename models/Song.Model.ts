import ImageModel from "./Image.Model";

export default interface SongModel {
    id: number;
    name: string;
    artistName: string;
    image?: ImageModel;
    recommendedSongs?: Array<SongModel>;
}