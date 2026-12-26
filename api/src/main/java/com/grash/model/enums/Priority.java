package com.grash.model.enums;

import java.util.Arrays;
import java.util.List;

public enum Priority {
    NONE(Arrays.asList(
            "None", "Aucune", "لا شيء", "Nema", "Keine", "Ninguna", "Nincs", "Nessuna", "なし", "Geen", "Brak",
            "Nenhum", "Нет", "Ingen", "Hiçbiri")),
    LOW(Arrays.asList(
            "Low", "Basse", "منخفض", "Nizak", "Niedrig", "Baja", "Alacsony", "Bassa", "低", "Laag", "Niski",
            "Baixa", "Низкий", "Låg", "Düşük")),
    MEDIUM(Arrays.asList(
            "Medium", "Moyenne", "متوسط", "Srednji", "Media", "Közepes", "中", "Gemiddeld", "Średni", "Média",
            "Средний", "Medel", "Orta")),
    HIGH(Arrays.asList(
            "High", "Haute", "مرتفع", "Visok", "Hoch", "Alta", "Magas", "高", "Hoog", "Wysoki", "Высокий",
            "Hög", "Yüksek"));

    private final List<String> strings;

    Priority(List<String> strings) {
        this.strings = strings;
    }

    public static Priority getPriorityFromString(String string) {
        for (Priority priority : Priority.values()) {
            if (priority.strings.stream().anyMatch(str -> str.equalsIgnoreCase(string))) {
                return priority;
            }
        }
        return NONE;
    }
}
