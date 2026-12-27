package com.grash.model.enums;

import java.util.Arrays;
import java.util.List;

public enum Status {
    OPEN(Arrays.asList(
            "Open", "Ouvert", "مفتوح", "Otvoren", "Offen", "Abierta", "Nyitott", "Aperto", "開始", "Otwarte",
            "Aberto", "Открыто", "Öppen", "Açık")),
    IN_PROGRESS(Arrays.asList(
            "IN_PROGRESS", "In Progress", "En cours", "قيد التنفيذ", "U toku", "In Bearbeitung", "En progreso",
            "Folyamatban", "In Corso", "進行中", "In Uitvoering", "W trakcie", "Em Andamento", "В процессе",
            "Pågår", "Devam Ediyor")),
    ON_HOLD(Arrays.asList(
            "ON_HOLD", "On hold", "En pause", "معلّق", "Na čekanju", "In Wartestellung", "En espera",
            "Várakozik", "In Attesa", "保留", "In de Wacht", "Wstrzymano", "Em Espera", "Приостановлено",
            "Parkerad", "Beklemede")),
    COMPLETE(Arrays.asList(
            "Complete", "Terminé", "مكتمل", "Završen", "Abgeschlossen", "Completa", "Termine", "Befejezett",
            "Completato", "完了", "Voltooid", "Ukończono", "Concluído", "Завершено", "Slutförd", "Tamamlandı"));

    private final List<String> strings;

    Status(List<String> strings) {
        this.strings = strings;
    }

    public static Status getStatusFromString(String string) {
        for (Status status : Status.values()) {
            if (status.strings.stream().anyMatch(str -> str.equalsIgnoreCase(string))) {
                return status;
            }
        }
        return OPEN;
    }

}
