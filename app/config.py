import os
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

DEFAULT_TRACKER_PUBLIC_URL = "https://juanai.com.cn/tracker/"


class Settings(BaseSettings):
    """应用配置；环境变量名与部署口径一致（SESSION_SECRET 等）。"""

    model_config = SettingsConfigDict(env_file=None, extra="ignore")

    session_secret: str
    tracker_db_path: str = "data/tracker.db"
    tracker_attachments_dir: str = "data/attachments"
    tracker_cookie_secure: bool = True
    tracker_cookie_path: str = "/tracker"
    tracker_session_ttl_hours: int = 720
    tracker_public_url: str = DEFAULT_TRACKER_PUBLIC_URL
    # 节点完成通知外发：空/未配＝对应通道跳过并记录（凭据只读环境配置，不进代码/日志）
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_security: str = "starttls"
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from: str = ""
    smtp_timeout_seconds: float = 5
    dingtalk_mode: str = ""
    dingtalk_relay_url: str = ""
    dingtalk_relay_userid: str = ""
    dingtalk_relay_token: str = ""
    dingtalk_client_id: str = ""
    dingtalk_client_secret: str = ""
    dingtalk_agent_id: str = ""
    dingtalk_timeout_seconds: float = 5


def get_settings() -> Settings:
    return Settings()


def ensure_attachments_dir(path: str) -> Path:
    target = Path(path)
    if target.exists():
        if not target.is_dir():
            raise RuntimeError(f"附件目录不可用：{path} 不是目录")
        if not os.access(target, os.W_OK | os.X_OK):
            raise RuntimeError(f"附件目录不可写：{path}")
        return target
    target.mkdir(parents=True, mode=0o700)
    return target
