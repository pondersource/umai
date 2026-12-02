declare module 'image-blob-reduce' {
    class ImageBlobReduce {

        public readonly pica: { options: { features: string[] } };

        public toBlob(in_blob: Blob, options?: { max?: number }): Promise<Blob>;

    }

    export default ImageBlobReduce;
}
