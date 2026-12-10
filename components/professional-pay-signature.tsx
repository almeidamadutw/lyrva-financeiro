"use client";

import { useId, useRef, useState, type PointerEvent } from "react";

import { Button } from "@/components/ui/button";

type SignaturePoint = { x: number; y: number };

type ProfessionalPaySignatureProps = {
  professionalName: string;
  dateLabel: string;
  unitLabel: string;
  onSubmit: (signatureDataUrl: string) => void;
  onCancel?: () => void;
  isSubmitting?: boolean;
};

function pointerPosition(event: PointerEvent<HTMLCanvasElement>): SignaturePoint {
  const canvas = event.currentTarget;
  const bounds = canvas.getBoundingClientRect();

  return {
    x: (event.clientX - bounds.left) * canvas.width / bounds.width,
    y: (event.clientY - bounds.top) * canvas.height / bounds.height,
  };
}

export function ProfessionalPaySignature({
  professionalName,
  dateLabel,
  unitLabel,
  onSubmit,
  onCancel,
  isSubmitting = false,
}: ProfessionalPaySignatureProps) {
  const instructionsId = useId();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const strokeRef = useRef<{ pointerId: number; point: SignaturePoint } | null>(null);
  const [hasSignature, setHasSignature] = useState(false);

  function startStroke(event: PointerEvent<HTMLCanvasElement>) {
    if (isSubmitting || strokeRef.current || event.button !== 0) return;

    event.currentTarget.setPointerCapture(event.pointerId);
    strokeRef.current = { pointerId: event.pointerId, point: pointerPosition(event) };
  }

  function drawStroke(event: PointerEvent<HTMLCanvasElement>) {
    const stroke = strokeRef.current;
    if (isSubmitting || stroke?.pointerId !== event.pointerId) return;

    const point = pointerPosition(event);
    if (point.x === stroke.point.x && point.y === stroke.point.y) return;

    const context = event.currentTarget.getContext("2d");
    if (!context) return;

    context.strokeStyle = "#172033";
    context.lineWidth = 4;
    context.lineCap = "round";
    context.beginPath();
    context.moveTo(stroke.point.x, stroke.point.y);
    context.lineTo(point.x, point.y);
    context.stroke();

    stroke.point = point;
    if (!hasSignature) setHasSignature(true);
  }

  function finishStroke(event: PointerEvent<HTMLCanvasElement>) {
    if (strokeRef.current?.pointerId !== event.pointerId) return;

    if (event.type === "pointerup") drawStroke(event);
    strokeRef.current = null;
  }

  function clearSignature() {
    const canvas = canvasRef.current;
    if (!canvas) return;

    canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
    strokeRef.current = null;
    setHasSignature(false);
  }

  function submitSignature() {
    const canvas = canvasRef.current;
    if (!canvas || !hasSignature || strokeRef.current || isSubmitting) return;

    onSubmit(canvas.toDataURL("image/png"));
  }

  return (
    <div className="space-y-4" aria-busy={isSubmitting}>
      <div className="text-sm">
        <p className="font-medium">{professionalName}</p>
        <p className="text-muted-foreground">{dateLabel} · {unitLabel}</p>
      </div>
      <div className="space-y-2">
        <p id={instructionsId} className="text-sm text-muted-foreground">
          Assine com o dedo ou a caneta para confirmar sua presença neste dia.
        </p>
        <div className="relative overflow-hidden rounded-xl border bg-white">
          <span aria-hidden="true" className="pointer-events-none absolute inset-x-4 bottom-[20%] border-b border-dashed border-slate-300" />
          <canvas
            ref={canvasRef}
            width={640}
            height={256}
            aria-label="Área para desenhar a assinatura"
            aria-describedby={instructionsId}
            aria-disabled={isSubmitting}
            className="relative block h-auto w-full touch-none cursor-crosshair"
            onPointerDown={startStroke}
            onPointerMove={drawStroke}
            onPointerUp={finishStroke}
            onPointerCancel={finishStroke}
            onLostPointerCapture={finishStroke}
          >
            Seu navegador precisa oferecer suporte à captura da assinatura na tela.
          </canvas>
        </div>
      </div>
      <span role="status" className="sr-only">{hasSignature ? "Assinatura pronta para confirmar" : "Área de assinatura vazia"}</span>
      <div className="flex flex-wrap justify-end gap-2">
        {onCancel && <Button type="button" variant="ghost" size="lg" disabled={isSubmitting} onClick={onCancel}>Cancelar</Button>}
        <Button type="button" variant="outline" size="lg" disabled={!hasSignature || isSubmitting} onClick={clearSignature}>Limpar</Button>
        <Button type="button" size="lg" disabled={!hasSignature || isSubmitting} onClick={submitSignature}>
          {isSubmitting ? "Salvando…" : "Confirmar presença"}
        </Button>
      </div>
    </div>
  );
}
