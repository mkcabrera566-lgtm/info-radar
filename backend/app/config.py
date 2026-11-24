from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=("../.env", ".env"), env_file_encoding="utf-8", extra="ignore"
    )

    database_path: str = "../data/radar.db"
    llm_api_key: str = ""
    llm_base_url: str = "https://api.openai.com/v1"
    llm_model: str = "gpt-4o-mini"
    fetch_interval_minutes: int = Field(default=30, gt=0)
    interest_keywords: str = "AI,Agent,LLM,Python,TypeScript,开源,工具"


settings = Settings()
