type AppError = {
  code?: string;
  message?: string;
};

export function getErrorDetails(error: unknown) {
  const value = (error ?? {}) as AppError;
  const code = typeof value.code === "string" ? value.code : "unknown";
  const rawMessage = typeof value.message === "string" ? value.message : String(error ?? "خطأ غير معروف");
  const offlineCodes = ["unavailable", "deadline-exceeded", "network-request-failed", "cancelled"];
  const isOffline = offlineCodes.some((item) => code.includes(item)) || /network|offline|internet|fetch failed/i.test(rawMessage);
  const description = isOffline
    ? "تعذر الاتصال بالخادم. تأكدي من الإنترنت ثم حاولي مرة أخرى."
    : code.includes("permission-denied")
      ? "ليس لديكِ صلاحية لتنفيذ العملية. سجلي الخروج ثم الدخول، وإذا استمرت المشكلة راجعي إعدادات Firebase."
      : code.includes("unauthenticated")
        ? "انتهت جلسة الدخول. سجلي الدخول مرة أخرى."
        : "تعذرت العملية. احتفظي بالتفاصيل التالية لإرسالها للمطور.";

  return { code, message: rawMessage, description };
}

export function formatErrorForUser(error: unknown) {
  const details = getErrorDetails(error);
  return `${details.description}\n\nرمز الخطأ: ${details.code}\nالتفاصيل: ${details.message}`;
}
