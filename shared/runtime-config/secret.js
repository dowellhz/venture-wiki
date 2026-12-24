function maskSecret(value) {
  if (!value) return "未配置";
  if (value.length <= 10) return `${value.slice(0, 2)}***`;
  return `${value.slice(0, 6)}...${value.slice(-4)}`;
}

function resolveMaskedSecret(nextValue, currentValue) {
  const value = String(nextValue || "").trim();
  if (!value) return "";
  if (currentValue && value === maskSecret(currentValue)) return currentValue;
  if (/^[^.\s]{2,6}\*{3,}|\.{3}/.test(value) && currentValue) return currentValue;
  return value;
}

function isMaskedSecretValue(value, currentValue = "") {
  const text = String(value || "").trim();
  if (!text) return true;
  if (currentValue && text === maskSecret(currentValue)) return true;
  return /^[^.\s]{2,6}\*{3,}|\.{3}/.test(text);
}

module.exports = {
  isMaskedSecretValue,
  maskSecret,
  resolveMaskedSecret
};
