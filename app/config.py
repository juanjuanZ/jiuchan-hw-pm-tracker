from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """应用配置；环境变量名与部署口径一致（SESSION_SECRET 等）。"""

    model_config = SettingsConfigDict(env_file=None, extra="ignore")

    session_secret: str
    tracker_db_path: str = "data/tracker.db"
    tracker_cookie_secure: bool = True
    tracker_cookie_path: str = "/tracker"
    tracker_session_ttl_hours: int = 720


def get_settings() -> Settings:
    return Settings()
