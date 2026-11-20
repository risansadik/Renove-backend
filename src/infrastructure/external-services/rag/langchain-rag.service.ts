import { injectable, inject } from "inversify";
import { createHash } from "crypto";
import { z } from "zod";

import { TYPES } from "../../../shared/constants/tokens";
import { COLLECTION_NAME, DOCUMENT_TTL_DAYS, RELEVANCE_THRESHOLD, TOP_K, VECTOR_SIZE } from "../../../shared/constants/index";
import { InternalServerError } from "../../../shared/utils/AppError";

import type { IRagService, RagInput, RawLevelPayload } from "../../../application/interfaces/services/rag/IRagService";
import type { IEmbeddingService } from "../../../application/interfaces/services/rag/IEmbeddingService";
import type { IVectorStoreService, VectorDocument } from "../../../application/interfaces/services/rag/IVectorStoreService";
import type { ISearchService } from "../../../application/interfaces/services/rag/ISearchService";
import { LlmClientProvider } from "./providers/llm-client.provider";
import { RawLevelSchema } from "./schema/level.schema";
import { LEVEL_PROMPT } from "./prompts/level.prompt";

@injectable()
export class LangChainRagService implements IRagService {
    constructor(
        @inject(TYPES.EmbeddingService) private readonly _embedding: IEmbeddingService,
        @inject(TYPES.VectorStoreService) private readonly _vectorStore: IVectorStoreService,
        @inject(TYPES.SearchService) private readonly _search: ISearchService,
        @inject(TYPES.LlmClient) private readonly _llmProvider: LlmClientProvider
    ) {}

    async generateLevels(input: RagInput): Promise<RawLevelPayload[]> {
        await this._vectorStore.ensureCollection(COLLECTION_NAME, VECTOR_SIZE).catch(() => {});

        const query = `${input.addictionType} addiction overcoming strategies habits ${input.interests.join(" ")}`;
        let queryVector: number[] = [];
        try {
            queryVector = await this._embedding.embed(query);
        } catch (err) {
            console.warn("[RagService] Embedding failed, proceeding with direct search:", err instanceof Error ? err.message : String(err));
        }

        let contextDocs: VectorDocument[] = [];
        if (queryVector.length > 0) {
            contextDocs = await this._vectorStore.searchWithScores(
                COLLECTION_NAME, queryVector, TOP_K, RELEVANCE_THRESHOLD
            ).catch(() => []);
        }

        if (contextDocs.length === 0) {
            const serperDocs = await this.fetchAndUpsertFromSerper(query, input.addictionType).catch(() => []);
            if (queryVector.length > 0) {
                contextDocs = await this._vectorStore.search(COLLECTION_NAME, queryVector, TOP_K).catch(() => []);
            }
            if (contextDocs.length === 0 && serperDocs.length > 0) {
                contextDocs = serperDocs;
            }
        } else if (queryVector.length > 0) {
            contextDocs = await this.refreshDocumentsIfNeeded(
                contextDocs, query, input.addictionType, queryVector
            ).catch(() => contextDocs);
        }

        const context = contextDocs.length > 0
            ? contextDocs.map((d) => d.text).join("\n\n")
            : "Use evidence-based recovery strategies and habit formation principles.";

        const previousLevelsContext = input.previousLevels && input.previousLevels.length > 0
            ? `\nPREVIOUS LEVELS CONTEXT (Do NOT regenerate these, just continue from them):\n${JSON.stringify(input.previousLevels, null, 2)}\n`
            : "";

        const raw = await this._llmProvider.invokeWithFallback(LEVEL_PROMPT, {
            addictionType: input.addictionType,
            severity: input.severity,
            interests: input.interests.join(", "),
            context,
            previousLevelsContext,
            startLevel: input.startLevel,
            endLevel: input.endLevel,
        });

        let parsed: unknown;
        try {
            // Clean markdown code blocks if wrapped by the LLM
            const clean = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
            parsed = JSON.parse(clean);
        } catch {
            throw new InternalServerError("LLM returned malformed JSON. Please try again.");
        }

        const expectedCount = input.endLevel - input.startLevel + 1;
        const DynamicLevelsArraySchema = z.array(RawLevelSchema).length(expectedCount);

        const validated = DynamicLevelsArraySchema.safeParse(parsed);
        if (!validated.success) {
            throw new InternalServerError("LLM output failed schema validation. Please try again.");
        }

        return validated.data;
    }

    private createDeterministicDocumentId(url: string): string {
        const hex = createHash("sha256").update(url).digest("hex");
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
    }

    private isDocumentStale(doc: VectorDocument): boolean {
        const indexedAt = doc.metadata.indexedAt as number | undefined;
        if (!indexedAt) return true;
        const ageMs = Date.now() - indexedAt;
        const ageDays = ageMs / (1000 * 60 * 60 * 24);
        return ageDays > DOCUMENT_TTL_DAYS;
    }

    private shouldRefreshDocuments(docs: VectorDocument[]): boolean {
        if (docs.length === 0) return false;
        const staleCount = docs.filter((d) => this.isDocumentStale(d)).length;
        return staleCount > docs.length / 2;
    }

    private async fetchAndUpsertFromSerper(query: string, addictionType: string): Promise<VectorDocument[]> {
        const searchResults = await this._search.search(query, 8);
        if (searchResults.length === 0) return [];

        let vectors: number[][] = [];
        try {
            vectors = await this._embedding.embedBatch(
                searchResults.map((r) => `${r.title}. ${r.snippet}`)
            );
        } catch (err) {
            console.warn("[RagService] embedBatch failed, using empty vectors:", err instanceof Error ? err.message : String(err));
        }

        const documents: VectorDocument[] = searchResults.map((r, i) => ({
            id: this.createDeterministicDocumentId(r.url),
            text: `${r.title}. ${r.snippet}`,
            vector: vectors[i] ?? [],
            metadata: {
                title: r.title,
                url: r.url,
                addictionType,
                indexedAt: Date.now(),
            },
        }));

        await this._vectorStore.upsert(COLLECTION_NAME, documents).catch(() => {});
        return documents;
    }

    private async refreshDocumentsIfNeeded(
        docs: VectorDocument[],
        query: string,
        addictionType: string,
        queryVector: number[]
    ): Promise<VectorDocument[]> {
        if (!this.shouldRefreshDocuments(docs)) {
            return docs;
        }

        await this.fetchAndUpsertFromSerper(query, addictionType);
        return this._vectorStore.search(COLLECTION_NAME, queryVector, TOP_K);
    }
}