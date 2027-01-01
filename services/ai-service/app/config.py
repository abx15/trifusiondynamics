from pydantic_settings import BaseSettings, SettingsConfigDict
from typing import Optional
from pydantic import model_validator


class Settings(BaseSettings):
    environment: str = "development"
    # Postgres (AI metadata: conversations index, knowledge docs, usage logs)
    database_url: str = ""
    # MongoDB (conversation messages, agent run documents)
    mongodb_url: str = ""
    # Pinecone (vector store for knowledge base / RAG)
    pinecone_api_key: Optional[str] = None
    pinecone_index: str = "agencyos-knowledge"
    pinecone_environment: Optional[str] = None  # legacy serverless env param
    # LLM providers
    anthropic_api_key: Optional[str] = None
    openai_api_key: Optional[str] = None
    gemini_api_key: Optional[str] = None
    # Embeddings provider: "openai" | "gemini" | "auto" (auto = first configured)
    embedding_provider: str = "auto"
    embedding_model: Optional[str] = None
    # RAG tuning
    rag_top_k: int = 5
    rag_similarity_threshold: float = 0.25
    chat_history_limit: int = 20
    ai_service_secret: Optional[str] = None
    agent_system_prompt: Optional[str] = None
    # Service-to-service callers may pass org/user context; these are trusted
    # only because the endpoint itself is gated by X-Internal-Secret.
    cors_allowed_origins: str = ""

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    @model_validator(mode="after")
    def _require_internal_secret_in_production(self) -> "Settings":
        if self.environment == "production" and not self.ai_service_secret:
            raise ValueError(
                "AI_SERVICE_SECRET must be set when ENVIRONMENT=production"
            )
        return self


settings = Settings()
