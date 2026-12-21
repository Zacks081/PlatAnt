/** El texto de la IA llega con las cifras entre ** **: se muestran en negrita y nada más. */
export function Formatted({ text }: { text: string }) {
  return text
    .split(/\*\*(.+?)\*\*/g)
    .map((part, index) => (index % 2 === 1 ? <strong key={index}>{part}</strong> : part));
}
