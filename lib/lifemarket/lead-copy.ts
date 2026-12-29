// Localized copy for the discovery form and the Pro leads panel.
// Language codes follow lib/lifemarket/translations.ts (en, es, zh); unknown values fall back to en.
import type { Language } from "@/lib/lifemarket/translations";

export interface LeadCopy {
  discoveryTitle: string;
  discoveryEyebrow: string;
  discoveryPrompt: string;
  discoverySubtitle: string;
  openDiscovery: string;
  close: string;
  cancel: string;
  submit: string;
  submitting: string;
  categoryLabel: string;
  categories: Record<"roof-replacement" | "exterior-painting", string>;
  zipLabel: string;
  sqFtLabel: string;
  sqFtPlaceholder: string;
  materialLabel: string;
  selectPlaceholder: string;
  materials: Record<string, string>;
  storiesLabel: string;
  photosLabel: string;
  photosHelp: string;
  removePhoto: string;
  choosePhotos: string;
  photosCount: (selected: number, max: number) => string;
  uploading: string;
  errUpload: string;
  errZip: string;
  errSqFt: string;
  errMaterial: string;
  errStories: string;
  errPhotoCount: (max: number) => string;
  errPhotoHttps: string;
  errSubmit: string;
  errNotConfigured: string;
  errLoginRequired: string;
  walletLabel: string;
  leadsTitle: string;
  leadsLoading: string;
  leadsEmpty: string;
  leadsLoadError: string;
  loginToView: string;
  unlock: string;
  unlocking: string;
  unlockSuccess: string;
  unlockAlreadyOpen: string;
  unlockCodes: Record<
    | "UNAUTHORIZED"
    | "SUBSCRIPTION_INACTIVE"
    | "LEAD_NOT_FOUND"
    | "NOT_A_LEAD_CATEGORY"
    | "WALLET_NOT_FOUND"
    | "ALREADY_UNLOCKED"
    | "EARLY_ACCESS_GOLD_PRO_ONLY"
    | "INSUFFICIENT_CREDITS"
    | "LEAD_FULL_OR_CLOSED"
    | "UNKNOWN",
    string
  >;
  earlyAccess: (hours: number, minutes: number) => string;
  zipPrefix: string;
  sqFtUnit: string;
  storiesUnit: string;
  requestReceived: string;
  requestReceivedBody: string;
  requestNumber: (code: string) => string;
  done: string;
  sendAnother: string;
}

const EN: LeadCopy = {
  discoveryTitle: "Discovery Form",
  discoveryEyebrow: "Custom & Large Projects",
  discoveryPrompt: "Roof replacement or exterior painting? Share your project details.",
  discoverySubtitle: "For multi-day, quote-based projects in Los Angeles.",
  openDiscovery: "Open discovery form",
  close: "Close",
  cancel: "Cancel",
  submit: "Send Request",
  submitting: "Sending...",
  categoryLabel: "Category",
  categories: { "roof-replacement": "Roof Replacement", "exterior-painting": "Exterior Painting" },
  zipLabel: "Los Angeles ZIP code",
  sqFtLabel: "Approximate area (sq ft)",
  sqFtPlaceholder: "2000",
  materialLabel: "Material",
  selectPlaceholder: "Select",
  materials: {
    "asphalt-shingle": "Asphalt shingle",
    tile: "Clay or concrete tile",
    metal: "Metal",
    "flat-membrane": "Flat roof membrane (TPO/EPDM)",
    stucco: "Stucco",
    "wood-siding": "Wood siding",
    "fiber-cement": "Fiber cement siding",
    "brick-masonry": "Brick or masonry",
  },
  storiesLabel: "Number of stories",
  photosLabel: "Photos (optional, up to 10 images)",
  photosHelp: "Image files only.",
  removePhoto: "Remove photo",
  choosePhotos: "Choose photos",
  photosCount: (selected, max) => `${selected} / ${max} selected`,
  uploading: "Uploading...",
  errUpload: "Photos could not be uploaded. Please try again.",
  errZip: "Please enter a valid Los Angeles ZIP code (e.g. 90012).",
  errSqFt: "Please enter a positive area in sq ft.",
  errMaterial: "Please select a material.",
  errStories: "Number of stories must be between 1 and 5.",
  errPhotoCount: (max) => `You can add up to ${max} photos.`,
  errPhotoHttps: "Photo links must start with https://.",
  errSubmit: "The request could not be sent. Please try again.",
  errNotConfigured: "Supabase is not configured.",
  errLoginRequired: "Please sign in to send a request.",
  walletLabel: "Credit balance",
  leadsTitle: "Open Requests",
  leadsLoading: "Loading requests...",
  leadsEmpty: "No open requests right now.",
  leadsLoadError: "Requests could not be loaded.",
  loginToView: "Sign in with a Pro account to view the requests panel.",
  unlock: "Open Request",
  unlocking: "Opening...",
  unlockSuccess: "Request opened. Your access has been enabled.",
  unlockAlreadyOpen: "This request is already unlocked; you can access it.",
  unlockCodes: {
    UNAUTHORIZED: "Please sign in to open this request.",
    SUBSCRIPTION_INACTIVE: "Your Pro subscription is inactive. Renew it to open requests.",
    LEAD_NOT_FOUND: "This request no longer exists.",
    NOT_A_LEAD_CATEGORY: "This item can't be opened as a request.",
    WALLET_NOT_FOUND: "No credit wallet was found for your account.",
    ALREADY_UNLOCKED: "This request is already unlocked.",
    EARLY_ACCESS_GOLD_PRO_ONLY: "This request is in early access for Gold Pro members only.",
    INSUFFICIENT_CREDITS: "Your credit balance is insufficient. Please add credits.",
    LEAD_FULL_OR_CLOSED: "This request is full or closed.",
    UNKNOWN: "An unexpected error occurred while opening the request. Please try again.",
  },
  earlyAccess: (hours, minutes) => `Gold Pro early access · ${hours} h ${minutes} min left`,
  zipPrefix: "ZIP",
  sqFtUnit: "sq ft",
  storiesUnit: "stories",
  requestReceived: "Request Received",
  requestReceivedBody: "Your request has been submitted. Matching Los Angeles pros will be notified shortly.",
  requestNumber: (code) => `Request No.: ${code}`,
  done: "Done",
  sendAnother: "Send Another Request",
};

const ES: LeadCopy = {
  discoveryTitle: "Formulario de evaluación",
  discoveryEyebrow: "Proyectos personalizados y grandes",
  discoveryPrompt: "¿Reemplazo de techo o pintura exterior? Comparte los detalles de tu proyecto.",
  discoverySubtitle: "Para proyectos de varios días con cotización en Los Ángeles.",
  openDiscovery: "Abrir formulario de evaluación",
  close: "Cerrar",
  cancel: "Cancelar",
  submit: "Enviar solicitud",
  submitting: "Enviando...",
  categoryLabel: "Categoría",
  categories: { "roof-replacement": "Reemplazo de techo", "exterior-painting": "Pintura exterior" },
  zipLabel: "Código postal de Los Ángeles",
  sqFtLabel: "Área aproximada (sq ft)",
  sqFtPlaceholder: "2000",
  materialLabel: "Material",
  selectPlaceholder: "Seleccionar",
  materials: {
    "asphalt-shingle": "Teja asfáltica",
    tile: "Teja de arcilla o concreto",
    metal: "Metal",
    "flat-membrane": "Membrana para techo plano (TPO/EPDM)",
    stucco: "Estuco",
    "wood-siding": "Revestimiento de madera",
    "fiber-cement": "Revestimiento de fibrocemento",
    "brick-masonry": "Ladrillo o mampostería",
  },
  storiesLabel: "Número de pisos",
  photosLabel: "Fotos (opcional, hasta 10 imágenes)",
  photosHelp: "Solo archivos de imagen.",
  removePhoto: "Quitar foto",
  choosePhotos: "Elegir fotos",
  photosCount: (selected, max) => `${selected} / ${max} seleccionadas`,
  uploading: "Subiendo...",
  errUpload: "No se pudieron subir las fotos. Inténtalo de nuevo.",
  errZip: "Introduce un código postal válido de Los Ángeles (ej. 90012).",
  errSqFt: "Introduce un área positiva en sq ft.",
  errMaterial: "Selecciona un material.",
  errStories: "El número de pisos debe estar entre 1 y 5.",
  errPhotoCount: (max) => `Puedes añadir hasta ${max} fotos.`,
  errPhotoHttps: "Los enlaces de fotos deben empezar con https://.",
  errSubmit: "No se pudo enviar la solicitud. Inténtalo de nuevo.",
  errNotConfigured: "Supabase no está configurado.",
  errLoginRequired: "Inicia sesión para enviar una solicitud.",
  walletLabel: "Saldo de créditos",
  leadsTitle: "Solicitudes abiertas",
  leadsLoading: "Cargando solicitudes...",
  leadsEmpty: "No hay solicitudes abiertas en este momento.",
  leadsLoadError: "No se pudieron cargar las solicitudes.",
  loginToView: "Inicia sesión con una cuenta Pro para ver el panel de solicitudes.",
  unlock: "Abrir solicitud",
  unlocking: "Abriendo...",
  unlockSuccess: "Solicitud abierta. Tu acceso se ha activado.",
  unlockAlreadyOpen: "Esta solicitud ya está desbloqueada; puedes acceder a ella.",
  unlockCodes: {
    UNAUTHORIZED: "Inicia sesión para abrir esta solicitud.",
    SUBSCRIPTION_INACTIVE: "Tu suscripción Pro no está activa. Renuévala para abrir solicitudes.",
    LEAD_NOT_FOUND: "Esta solicitud ya no existe.",
    NOT_A_LEAD_CATEGORY: "Este elemento no se puede abrir como solicitud.",
    WALLET_NOT_FOUND: "No se encontró una billetera de créditos para tu cuenta.",
    ALREADY_UNLOCKED: "Esta solicitud ya está desbloqueada.",
    EARLY_ACCESS_GOLD_PRO_ONLY: "Esta solicitud está en acceso anticipado solo para miembros Gold Pro.",
    INSUFFICIENT_CREDITS: "Tu saldo de créditos es insuficiente. Añade créditos.",
    LEAD_FULL_OR_CLOSED: "Esta solicitud está llena o cerrada.",
    UNKNOWN: "Ocurrió un error inesperado al abrir la solicitud. Inténtalo de nuevo.",
  },
  earlyAccess: (hours, minutes) => `Acceso anticipado Gold Pro · quedan ${hours} h ${minutes} min`,
  zipPrefix: "ZIP",
  sqFtUnit: "sq ft",
  storiesUnit: "pisos",
  requestReceived: "Solicitud recibida",
  requestReceivedBody: "Tu solicitud ha sido enviada. Los profesionales de Los Ángeles compatibles serán notificados en breve.",
  requestNumber: (code) => `Nº de solicitud: ${code}`,
  done: "Listo",
  sendAnother: "Enviar otra solicitud",
};

const ZH: LeadCopy = {
  discoveryTitle: "需求勘察表",
  discoveryEyebrow: "定制与大型项目",
  discoveryPrompt: "屋顶更换还是外墙喷漆？请告诉我们您的项目详情。",
  discoverySubtitle: "适用于洛杉矶需多日施工、按报价执行的项目。",
  openDiscovery: "打开需求勘察表",
  close: "关闭",
  cancel: "取消",
  submit: "发送请求",
  submitting: "发送中...",
  categoryLabel: "类别",
  categories: { "roof-replacement": "屋顶更换", "exterior-painting": "外墙喷漆" },
  zipLabel: "洛杉矶邮政编码",
  sqFtLabel: "大致面积（平方英尺）",
  sqFtPlaceholder: "2000",
  materialLabel: "材料",
  selectPlaceholder: "请选择",
  materials: {
    "asphalt-shingle": "沥青瓦",
    tile: "黏土或混凝土瓦",
    metal: "金属",
    "flat-membrane": "平屋顶卷材（TPO/EPDM）",
    stucco: "灰泥",
    "wood-siding": "木质护墙板",
    "fiber-cement": "纤维水泥板",
    "brick-masonry": "砖或砌体",
  },
  storiesLabel: "楼层数",
  photosLabel: "照片（可选，最多 10 张图片）",
  photosHelp: "仅支持图片文件。",
  removePhoto: "移除照片",
  choosePhotos: "选择照片",
  photosCount: (selected, max) => `已选择 ${selected} / ${max} 张`,
  uploading: "上传中...",
  errUpload: "照片上传失败，请重试。",
  errZip: "请输入有效的洛杉矶邮政编码（例如 90012）。",
  errSqFt: "请输入正数的平方英尺面积。",
  errMaterial: "请选择材料。",
  errStories: "楼层数必须在 1 到 5 之间。",
  errPhotoCount: (max) => `最多可添加 ${max} 张照片。`,
  errPhotoHttps: "照片链接必须以 https:// 开头。",
  errSubmit: "请求发送失败，请重试。",
  errNotConfigured: "Supabase 未配置。",
  errLoginRequired: "请登录后再发送请求。",
  walletLabel: "积分余额",
  leadsTitle: "开放中的请求",
  leadsLoading: "正在加载请求...",
  leadsEmpty: "目前没有开放中的请求。",
  leadsLoadError: "无法加载请求。",
  loginToView: "请使用专家账户登录以查看请求面板。",
  unlock: "打开请求",
  unlocking: "打开中...",
  unlockSuccess: "请求已打开，您的访问权限已开启。",
  unlockAlreadyOpen: "此请求已解锁，您可以查看。",
  unlockCodes: {
    UNAUTHORIZED: "请登录后再打开此请求。",
    SUBSCRIPTION_INACTIVE: "您的专家订阅未生效。请续订后再打开请求。",
    LEAD_NOT_FOUND: "此请求已不存在。",
    NOT_A_LEAD_CATEGORY: "此项目无法作为请求打开。",
    WALLET_NOT_FOUND: "未找到您账户的积分钱包。",
    ALREADY_UNLOCKED: "此请求已解锁。",
    EARLY_ACCESS_GOLD_PRO_ONLY: "此请求仅对 Gold Pro 会员开放抢先访问。",
    INSUFFICIENT_CREDITS: "您的积分余额不足，请充值。",
    LEAD_FULL_OR_CLOSED: "此请求已满或已关闭。",
    UNKNOWN: "打开请求时发生意外错误，请重试。",
  },
  earlyAccess: (hours, minutes) => `Gold Pro 抢先访问 · 剩余 ${hours} 小时 ${minutes} 分钟`,
  zipPrefix: "邮编",
  sqFtUnit: "平方英尺",
  storiesUnit: "层",
  requestReceived: "请求已收到",
  requestReceivedBody: "您的请求已提交。洛杉矶匹配的专家将很快收到通知。",
  requestNumber: (code) => `请求编号：${code}`,
  done: "完成",
  sendAnother: "发送另一个请求",
};

const LEAD_COPY: Record<Language, LeadCopy> = { en: EN, es: ES, zh: ZH };

/** Returns localized copy for the given site language; unknown values fall back to en. */
export function getLeadCopy(language: Language | string | null | undefined): LeadCopy {
  if (language === "es" || language === "zh") return LEAD_COPY[language];
  return EN;
}
