package com.tttn.jobrecommendation.modules.skill.service;

import com.tttn.jobrecommendation.common.exception.AppException;
import com.tttn.jobrecommendation.common.exception.ErrorCode;
import com.tttn.jobrecommendation.common.utils.SkillNameNormalizer;
import com.tttn.jobrecommendation.infrastructure.ai.skill.SkillCatalogCanonicalizer;
import com.tttn.jobrecommendation.modules.skill.entity.Skill;
import com.tttn.jobrecommendation.modules.skill.repository.SkillRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.Optional;

/**
 * PostgreSQL upsert joins the profile transaction. Concurrent custom-skill names
 * reuse the winner without poisoning the transaction or leaving catalog orphans on rollback.
 */
@Service
@RequiredArgsConstructor
public class SkillCatalogService {

    private final SkillRepository skillRepository;
    private final SkillCatalogCanonicalizer canonicalizer;

    public Optional<Skill> findByNormalizedName(String normalizedName) {
        return skillRepository.findByNormalizedName(normalizedName);
    }

    public String jobCatalogKey(String name) {
        if (name == null || name.codePoints().anyMatch(Character::isISOControl)) {
            throw new AppException(ErrorCode.BAD_REQUEST, "Invalid skill name");
        }
        try {
            String canonical = canonicalizer.canonicalize(name);
            return canonicalizer.canonicalSkills().contains(canonical) ? canonical : SkillNameNormalizer.normalize(name);
        } catch (IllegalArgumentException exception) {
            throw new AppException(ErrorCode.BAD_REQUEST, "Invalid skill name");
        }
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public Long resolveJobSkill(String name, String key) {
        var exact = skillRepository.findIdByNormalizedName(key);
        if (exact.isPresent()) {
            return exact.get();
        }
        if (canonicalizer.canonicalSkills().contains(key)) {
            var aliases = canonicalizer.aliasToCanonical().entrySet().stream()
                    .filter(alias -> alias.getValue().equals(key))
                    .map(java.util.Map.Entry::getKey)
                    .toList();
            var matches = skillRepository.findIdsByAliases(aliases);
            if (!matches.isEmpty()) {
                return matches.getFirst();
            }
            skillRepository.insertIfAbsent(key, key, null);
        } else {
            skillRepository.insertIfAbsent(name.strip(), key, null);
        }
        return skillRepository.findIdByNormalizedName(key)
                .orElseThrow(() -> new AppException(ErrorCode.RECRUITMENT_STATE_CONFLICT, "Skill changed; reload the catalog"));
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public Skill create(String name, String normalizedName, String category) {
        skillRepository.insertIfAbsent(name, normalizedName, category);
        return skillRepository.findByNormalizedName(normalizedName).orElseThrow();
    }
}
