package com.tttn.jobrecommendation.modules.skill.service;

import com.tttn.jobrecommendation.common.response.PageResponse;
import com.tttn.jobrecommendation.common.exception.AppException;
import com.tttn.jobrecommendation.common.exception.ErrorCode;
import com.tttn.jobrecommendation.infrastructure.ai.skill.SkillCatalogCanonicalizer;
import com.tttn.jobrecommendation.modules.skill.dto.request.SkillFilterRequest;
import com.tttn.jobrecommendation.modules.skill.entity.Skill;
import com.tttn.jobrecommendation.modules.skill.repository.SkillRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class CanonicalSkillSearchService {
    private final SkillRepository repository;
    private final SkillCatalogCanonicalizer canonicalizer;

    public record Result(Long id, String name, String canonicalName, List<String> aliases) {}

    @Transactional(readOnly = true)
    public PageResponse<Result> search(SkillFilterRequest request) {
        Map<String, List<Skill>> groups = new TreeMap<>();
        for (Skill skill : repository.findAll()) {
            String name = skill.getNormalizedName() == null || skill.getNormalizedName().isBlank()
                    ? skill.getName() : skill.getNormalizedName();
            String canonical = canonicalizer.canonicalize(name);
            groups.computeIfAbsent(canonical, ignored -> new ArrayList<>()).add(skill);
        }
        canonicalizer.canonicalSkills().forEach(key -> groups.computeIfAbsent(key, ignored -> new ArrayList<>()));
        Map<String, List<String>> aliasesByCanonical = canonicalizer.aliasToCanonical().entrySet().stream()
                .collect(Collectors.groupingBy(Map.Entry::getValue,
                        Collectors.mapping(Map.Entry::getKey, Collectors.toList())));

        String query;
        try {
            query = request.getKeyword() == null || request.getKeyword().isBlank() ? ""
                    : SkillCatalogCanonicalizer.normalize(request.getKeyword());
        } catch (IllegalArgumentException exception) {
            throw new AppException(ErrorCode.BAD_REQUEST, "Invalid skill search");
        }
        List<Result> results = groups.entrySet().stream().map(entry -> {
            String key = entry.getKey();
            List<Skill> skills = entry.getValue();
            Skill preferred = skills.stream()
                    .filter(s -> s.getNormalizedName() != null &&
                            (key.equals(s.getNormalizedName()) ||
                                    key.equals(canonicalizer.aliasToCanonical().get(s.getNormalizedName()))))
                    .min(Comparator
                    .comparing((Skill s) -> !key.equals(s.getNormalizedName()))
                    .thenComparing(Skill::getId)).orElse(null);
            List<String> aliases = new ArrayList<>(aliasesByCanonical.getOrDefault(key, List.of()));
            if (!aliases.contains(key)) aliases.add(key);
            for (Skill skill : skills) {
                String alias = skill.getNormalizedName() == null || skill.getNormalizedName().isBlank()
                        ? skill.getName() : skill.getNormalizedName();
                alias = SkillCatalogCanonicalizer.normalize(alias);
                if (!aliases.contains(alias)) aliases.add(alias);
            }
            aliases.sort(String::compareTo);
            return new Result(preferred == null ? null : preferred.getId(), key, key, List.copyOf(aliases));
        }).filter(result -> result.aliases().stream().anyMatch(alias -> alias.contains(query))
                || result.canonicalName().contains(query)).toList();
        int page = request.getPage() == null ? 1 : request.getPage();
        int size = request.getSize() == null ? 20 : request.getSize();
        int from = (int) Math.min((long) (page - 1) * size, results.size());
        int to = Math.min(from + size, results.size());
        return new PageResponse<>(results.subList(from, to), page, size, results.size(),
                (int) ((results.size() + (long) size - 1) / size));
    }
}
