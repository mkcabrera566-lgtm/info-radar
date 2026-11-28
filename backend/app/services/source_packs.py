"""Curated starter packs of high-signal information sources."""

from app.models import SourceOut, SourcePackItemOut, SourcePackOut
from app.services.source_io import source_dedup_key

CURATED_SOURCE_PACKS: tuple[dict, ...] = (
    {
        "id": "ai-frontier",
        "name": "AI 前沿与大模型",
        "description": "追踪头部实验室官方发布、开源推理引擎与 AI 工程实践，高信噪比直达一手动态。",
        "category": "AI 前沿",
        "badge": "热门推荐",
        "sources": [
            {
                "name": "OpenAI News",
                "type": "rss",
                "category": "AI 前沿",
                "config": {"url": "https://openai.com/news/rss.xml"},
                "description": "OpenAI 官方博客与新模型发布动态",
            },
            {
                "name": "Hugging Face Blog",
                "type": "rss",
                "category": "AI 前沿",
                "config": {"url": "https://huggingface.co/blog/feed.xml"},
                "description": "开源模型、数据集与多模态技术深度文章",
            },
            {
                "name": "Simon Willison's Weblog",
                "type": "rss",
                "category": "AI 前沿",
                "config": {"url": "https://simonwillison.net/atom/everything/"},
                "description": "高频一线 LLM 工程实战与工具评测",
            },
            {
                "name": "Google DeepMind Blog",
                "type": "rss",
                "category": "AI 前沿",
                "config": {"url": "https://deepmind.google/blog/rss.xml"},
                "description": "DeepMind 前沿研究与基础模型进展",
            },
            {
                "name": "vLLM Releases",
                "type": "github_releases",
                "category": "AI 前沿",
                "config": {"repo": "vllm-project/vllm"},
                "description": "主流 LLM 高吞吐推理引擎版本更新",
            },
            {
                "name": "Ollama Releases",
                "type": "github_releases",
                "category": "AI 前沿",
                "config": {"repo": "ollama/ollama"},
                "description": "本地大模型运行工具重要版本发布",
            },
            {
                "name": "GitHub Python 7日热门",
                "type": "github_trending",
                "category": "AI 前沿",
                "config": {"days": 7, "language": "python", "limit": 15},
                "description": "近一周最受关注的 Python / AI 开源项目",
            },
        ],
    },
    {
        "id": "engineering-arch",
        "name": "软件工程与系统架构",
        "description": "覆盖全球开发者热议议题、大规模基础设施工程博客与现代后端工具链版本动态。",
        "category": "软件工程",
        "badge": "硬核工程",
        "sources": [
            {
                "name": "Hacker News Top",
                "type": "hackernews",
                "category": "软件工程",
                "config": {"limit": 30},
                "description": "全球极客与创业者最活跃的技术风向标",
            },
            {
                "name": "Cloudflare Blog",
                "type": "rss",
                "category": "软件工程",
                "config": {"url": "https://blog.cloudflare.com/rss/"},
                "description": "边缘网络、分布式系统与性能调优实战",
            },
            {
                "name": "Martin Fowler",
                "type": "rss",
                "category": "软件工程",
                "config": {"url": "https://martinfowler.com/feed.atom"},
                "description": "软件架构、重构与工程实践经典专栏",
            },
            {
                "name": "Rust Blog",
                "type": "rss",
                "category": "软件工程",
                "config": {"url": "https://blog.rust-lang.org/feed.xml"},
                "description": "Rust 语言核心特性与生态演进官方公告",
            },
            {
                "name": "uv Releases",
                "type": "github_releases",
                "category": "软件工程",
                "config": {"repo": "astral-sh/uv"},
                "description": "极速 Python 包与项目管理工具更新日志",
            },
            {
                "name": "FastAPI Releases",
                "type": "github_releases",
                "category": "软件工程",
                "config": {"repo": "fastapi/fastapi"},
                "description": "现代 Python Web 框架版本发布追踪",
            },
        ],
    },
    {
        "id": "chinese-tech",
        "name": "中文深度技术与观察",
        "description": "精选更新稳定、内容扎实的中文技术团队博客与科技独立专栏，补齐中文语境视角。",
        "category": "中文深度",
        "badge": "中文精选",
        "sources": [
            {
                "name": "阮一峰的网络日志",
                "type": "rss",
                "category": "中文深度",
                "config": {"url": "https://www.ruanyifeng.com/blog/atom.xml"},
                "description": "科技爱好者周刊与前沿技术趋势解读",
            },
            {
                "name": "美团技术团队",
                "type": "rss",
                "category": "中文深度",
                "config": {"url": "https://tech.meituan.com/feed/"},
                "description": "高并发架构、算法工程与大厂实践复盘",
            },
            {
                "name": "少数派",
                "type": "rss",
                "category": "中文深度",
                "config": {"url": "https://sspai.com/feed"},
                "description": "效率工具、数字工作流与产品体验评测",
            },
            {
                "name": "博客园精华",
                "type": "rss",
                "category": "中文深度",
                "config": {"url": "https://feed.cnblogs.com/blog/picked/rss"},
                "description": "中文开发者社区精选长文与踩坑总结",
            },
            {
                "name": "V2EX 最新主题",
                "type": "rss",
                "category": "中文深度",
                "config": {"url": "https://www.v2ex.com/index.xml"},
                "description": "中文独立开发者与技术人实时讨论热帖",
            },
        ],
    },
    {
        "id": "frontend-indie",
        "name": "前端生态与产品构建",
        "description": "聚焦现代 Web 界面设计、TypeScript 热门开源项目与核心框架演进。",
        "category": "前端与产品",
        "badge": "Web / 设计",
        "sources": [
            {
                "name": "Josh W. Comeau",
                "type": "rss",
                "category": "前端与产品",
                "config": {"url": "https://www.joshwcomeau.com/rss.xml"},
                "description": "交互细节、CSS 排版与 React 心智模型深解",
            },
            {
                "name": "Smashing Magazine",
                "type": "rss",
                "category": "前端与产品",
                "config": {"url": "https://www.smashingmagazine.com/feed/"},
                "description": "Web 体验设计、可访问性与前端工程专题",
            },
            {
                "name": "CSS-Tricks",
                "type": "rss",
                "category": "前端与产品",
                "config": {"url": "https://css-tricks.com/feed/"},
                "description": "现代浏览器布局与前端开发技巧",
            },
            {
                "name": "Vite Releases",
                "type": "github_releases",
                "category": "前端与产品",
                "config": {"repo": "vitejs/vite"},
                "description": "下一代前端构建工具链版本发布",
            },
            {
                "name": "React Releases",
                "type": "github_releases",
                "category": "前端与产品",
                "config": {"repo": "facebook/react"},
                "description": "React 核心版本与新特性更新追踪",
            },
            {
                "name": "GitHub TypeScript 7日热门",
                "type": "github_trending",
                "category": "前端与产品",
                "config": {"days": 7, "language": "typescript", "limit": 15},
                "description": "近一周高增长 TypeScript 开源项目与工具",
            },
        ],
    },
    {
        "id": "cloud-security",
        "name": "云原生与安全基建",
        "description": "关注容器编排、可观测性、安全漏洞预警与 Go 语言云原生生态动态。",
        "category": "云原生与安全",
        "badge": "基建安全",
        "sources": [
            {
                "name": "Kubernetes Blog",
                "type": "rss",
                "category": "云原生与安全",
                "config": {"url": "https://kubernetes.io/feed.xml"},
                "description": "Kubernetes 官方发布说明与架构特性解读",
            },
            {
                "name": "CNCF Blog",
                "type": "rss",
                "category": "云原生与安全",
                "config": {"url": "https://www.cncf.io/feed/"},
                "description": "云原生计算基金会项目动态与行业报告",
            },
            {
                "name": "Krebs on Security",
                "type": "rss",
                "category": "云原生与安全",
                "config": {"url": "https://krebsonsecurity.com/feed/"},
                "description": "深度网络安全事件调查与威胁情报",
            },
            {
                "name": "Docker Compose Releases",
                "type": "github_releases",
                "category": "云原生与安全",
                "config": {"repo": "docker/compose"},
                "description": "容器编排工具链版本与安全更新",
            },
            {
                "name": "Prometheus Releases",
                "type": "github_releases",
                "category": "云原生与安全",
                "config": {"repo": "prometheus/prometheus"},
                "description": "云原生监控告警核心组件发布追踪",
            },
            {
                "name": "GitHub Go 7日热门",
                "type": "github_trending",
                "category": "云原生与安全",
                "config": {"days": 7, "language": "go", "limit": 15},
                "description": "近一周 Go 语言基础设施与热门开源项目",
            },
        ],
    },
    {
        "id": "macro-geopolitics",
        "name": "全球政治与宏观经济",
        "description": "汇聚央行与多边机构一手公告、顶级智库战略长文及欧美/亚太/中文财经媒体，多视角追踪全球政经脉动。",
        "category": "政治经济",
        "badge": "宏观政经",
        "sources": [
            {
                "name": "Federal Reserve Press Releases",
                "type": "rss",
                "category": "政治经济",
                "config": {"url": "https://www.federalreserve.gov/feeds/press_all.xml"},
                "description": "美联储利率决议、货币政策与官方新闻稿",
            },
            {
                "name": "IMF Blog",
                "type": "rss",
                "category": "政治经济",
                "config": {"url": "https://www.imf.org/en/Blogs/rss"},
                "description": "国际货币基金组织全球经济增长、通胀与财政研究",
            },
            {
                "name": "Project Syndicate",
                "type": "rss",
                "category": "政治经济",
                "config": {"url": "https://www.project-syndicate.org/rss"},
                "description": "诺奖经济学家、前央行行长与政要深度评论专栏",
            },
            {
                "name": "Foreign Affairs",
                "type": "rss",
                "category": "政治经济",
                "config": {"url": "https://www.foreignaffairs.com/rss.xml"},
                "description": "国际关系、大国博弈与地缘战略权威期刊",
            },
            {
                "name": "Brookings Institution",
                "type": "rss",
                "category": "政治经济",
                "config": {"url": "https://www.brookings.edu/feed/"},
                "description": "布鲁金斯学会公共政策、贸易与宏观经济研究",
            },
            {
                "name": "The Economist · Finance & Economics",
                "type": "rss",
                "category": "政治经济",
                "config": {"url": "https://www.economist.com/finance-and-economics/rss.xml"},
                "description": "《经济学人》全球金融市场与宏观经济深度分析",
            },
            {
                "name": "The Economist · International",
                "type": "rss",
                "category": "政治经济",
                "config": {"url": "https://www.economist.com/international/rss.xml"},
                "description": "《经济学人》国际政治与跨国趋势报道",
            },
            {
                "name": "FT 中文网",
                "type": "rss",
                "category": "政治经济",
                "config": {"url": "https://www.ftchinese.com/rss/feed"},
                "description": "英国《金融时报》中文全球财经与时政观察",
            },
            {
                "name": "Nikkei Asia",
                "type": "rss",
                "category": "政治经济",
                "config": {"url": "https://asia.nikkei.com/rss/feed/nar"},
                "description": "《日经亚洲》亚太地缘政治、经济与产业链动态",
            },
        ],
    },
)


def _installed_keys(existing_sources: list[SourceOut]) -> set[str]:
    keys: set[str] = set()
    for source in existing_sources:
        try:
            keys.add(source_dedup_key(source.type, source.config))
        except (ValueError, TypeError, OverflowError):
            continue
    return keys


def list_source_packs(existing_sources: list[SourceOut]) -> list[SourcePackOut]:
    installed = _installed_keys(existing_sources)
    packs: list[SourcePackOut] = []
    for raw in CURATED_SOURCE_PACKS:
        items: list[SourcePackItemOut] = []
        installed_count = 0
        for src in raw["sources"]:
            key = source_dedup_key(src["type"], src["config"])
            is_installed = key in installed
            if is_installed:
                installed_count += 1
            items.append(
                SourcePackItemOut(
                    name=src["name"],
                    type=src["type"],
                    category=src["category"],
                    config=src["config"],
                    description=src.get("description", ""),
                    installed=is_installed,
                )
            )
        packs.append(
            SourcePackOut(
                id=raw["id"],
                name=raw["name"],
                description=raw["description"],
                category=raw["category"],
                badge=raw.get("badge", ""),
                total_count=len(items),
                installed_count=installed_count,
                sources=items,
            )
        )
    return packs


def get_source_pack_sources(pack_id: str) -> list[dict] | None:
    for raw in CURATED_SOURCE_PACKS:
        if raw["id"] == pack_id:
            return [
                {
                    "name": src["name"],
                    "type": src["type"],
                    "category": src["category"],
                    "config": src["config"],
                    "enabled": True,
                }
                for src in raw["sources"]
            ]
    return None
