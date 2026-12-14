import { useEffect, useRef, useState } from "react";
import { randomName } from "../builder/history";
import { Button, IconButton } from "./controls";
import { IconDice } from "./icons";

/** Largo máximo del nombre. */
const MAX_LENGTH = 28;

interface NameDialogProps {
  /** "nuevo": se acaba de crear el muñeco; "renombrar": click en el título de la barra. */
  kind: "nuevo" | "renombrar";
  name: string;
  onSave: (name: string) => void;
  onClose: () => void;
}

/**
 * Diálogo para ponerle nombre al muñeco: aparece al crear uno nuevo (con un
 * nombre al azar ya escrito y seleccionado) y al tocar el nombre en la barra.
 * Enter guarda; Esc o tocar afuera cancela (el muñeco nuevo se queda con el
 * nombre al azar). El dado propone otro nombre.
 */
export default function NameDialog({ kind, name, onSave, onClose }: NameDialogProps) {
  const [value, setValue] = useState(name);
  const input = useRef<HTMLInputElement>(null);
  const trimmed = value.trim();

  useEffect(() => {
    // en celulares abrir el teclado encima de todo molesta menos que buscar el campo
    input.current?.focus();
    input.current?.select();
  }, []);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const save = () => {
    if (!trimmed) return;
    onSave(trimmed);
    onClose();
  };

  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center p-4">
      <button
        type="button"
        aria-label="Cerrar"
        className="absolute inset-0 cursor-default bg-neutral-900/25 backdrop-blur-[2px]"
        onClick={onClose}
      />
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="name-dialog-title"
        className="relative flex w-full max-w-sm flex-col gap-3 rounded-2xl bg-white/90 p-4 shadow-xl backdrop-blur-md"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div>
          <h2 id="name-dialog-title" className="text-base font-semibold text-neutral-900">
            {kind === "nuevo" ? "Muñeco nuevo" : "Cambiar el nombre"}
          </h2>
          {kind === "nuevo" && <p className="text-sm text-neutral-600">¿Cómo se llama?</p>}
        </div>
        <div className="flex items-center gap-1">
          <input
            ref={input}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="Ponele un nombre"
            maxLength={MAX_LENGTH}
            aria-label="Nombre del muñeco"
            // 16 px en celulares: con menos, iOS hace zoom al escribir
            className="min-w-0 flex-1 rounded-xl bg-white px-3 py-2 text-base font-semibold text-neutral-900 ring-1 ring-neutral-900/10 outline-none placeholder:font-normal placeholder:text-neutral-400 focus:ring-2 focus:ring-amber-400"
          />
          <IconButton
            label="Otro nombre al azar"
            onClick={() => {
              setValue(randomName(value));
              input.current?.focus();
            }}
          >
            <IconDice />
          </IconButton>
        </div>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>{kind === "nuevo" ? "Después" : "Cancelar"}</Button>
          <Button primary disabled={!trimmed} onClick={save}>
            Listo
          </Button>
        </div>
      </form>
    </div>
  );
}
