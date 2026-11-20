import { injectable, inject } from "inversify";
import { QdrantClient } from "@qdrant/js-client-rest";
import { TYPES } from "../../../shared/constants/tokens";
import { QdrantClientProvider } from "./providers/qdrant-client.provider";
import type {
    IVectorStoreService,
    VectorDocument,
} from "../../../application/interfaces/services/rag/IVectorStoreService";

@injectable()
export class QdrantVectorStoreService implements IVectorStoreService {
    private readonly _client: QdrantClient;

    constructor(
        @inject(TYPES.QdrantClient) private readonly _qdrantProvider: QdrantClientProvider
    ) {
        this._client = this._qdrantProvider.getClient();
    }

    async ensureCollection(collectionName: string, vectorSize: number): Promise<void> {
        try {
            const { collections } = await this._client.getCollections();
            const exists = collections.some((c) => c.name === collectionName);
            if (!exists) {
                await this._client.createCollection(collectionName, {
                    vectors: { size: vectorSize, distance: "Cosine" },
                });
            }
        } catch (err) {
            console.warn("[Qdrant] ensureCollection skipped / unavailable:", err instanceof Error ? err.message : String(err));
        }
    }

    async upsert(collectionName: string, documents: VectorDocument[]): Promise<void> {
        try {
            await this._client.upsert(collectionName, {
                wait: true,
                points: documents.map((doc) => ({
                    id: doc.id,
                    vector: doc.vector,
                    payload: { text: doc.text, ...doc.metadata },
                })),
            });
        } catch (err) {
            console.warn("[Qdrant] upsert skipped / unavailable:", err instanceof Error ? err.message : String(err));
        }
    }

    async search(
        collectionName: string,
        vector: number[],
        topK: number
    ): Promise<VectorDocument[]> {
        try {
            const results = await this._client.search(collectionName, {
                vector,
                limit: topK,
                with_payload: true,
            });
            return results.map((r) => ({
                id: String(r.id),
                text: String(r.payload?.text ?? ""),
                vector: [],
                metadata: r.payload as Record<string, unknown>,
                score: r.score,
            }));
        } catch (err) {
            console.warn("[Qdrant] search fallback (empty):", err instanceof Error ? err.message : String(err));
            return [];
        }
    }

    async searchWithScores(
        collectionName: string,
        vector: number[],
        topK: number,
        scoreThreshold: number
    ): Promise<VectorDocument[]> {
        try {
            const results = await this._client.search(collectionName, {
                vector,
                limit: topK,
                with_payload: true,
                score_threshold: scoreThreshold,
            });
            return results.map((r) => ({
                id: String(r.id),
                text: String(r.payload?.text ?? ""),
                vector: [],
                metadata: r.payload as Record<string, unknown>,
                score: r.score,
            }));
        } catch (err) {
            console.warn("[Qdrant] searchWithScores fallback (empty):", err instanceof Error ? err.message : String(err));
            return [];
        }
    }

    async deleteByIds(collectionName: string, ids: string[]): Promise<void> {
        if (ids.length === 0) return;
        try {
            await this._client.delete(collectionName, {
                wait: true,
                points: ids,
            });
        } catch (err) {
            console.warn("[Qdrant] deleteByIds skipped / unavailable:", err instanceof Error ? err.message : String(err));
        }
    }
}
