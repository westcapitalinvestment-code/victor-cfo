"use client";

// Abre el chat de VICTOR con una pregunta ya escrita (evento victor:abrir, ver victor-chat.tsx).
export default function BotonPreguntar({ pregunta, texto = "Preguntarle a VICTOR" }: { pregunta: string; texto?: string }) {
  return (
    <button
      type="button"
      className="vc-btn-primary mt-2 inline-block"
      onClick={() => window.dispatchEvent(new CustomEvent("victor:abrir", { detail: { mensaje: pregunta } }))}
    >
      {texto}
    </button>
  );
}
