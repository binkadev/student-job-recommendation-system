package com.tttn.jobrecommendation.modules.skill.repository;

import com.tttn.jobrecommendation.modules.skill.entity.Skill;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.Lock;

public interface SkillRepository extends JpaRepository<Skill, Long>, JpaSpecificationExecutor<Skill> {

    Optional<Skill> findByNormalizedName(String normalizedName);

    boolean existsByNormalizedName(String normalizedName);

    @Query("select s.id from Skill s where s.normalizedName = :key")
    Optional<Long> findIdByNormalizedName(@Param("key") String key);

    @Query("select s.id from Skill s where s.normalizedName in :aliases order by s.id")
    List<Long> findIdsByAliases(@Param("aliases") Collection<String> aliases);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select s from Skill s where s.id in :ids order by s.id")
    List<Skill> lockByIds(@Param("ids") Collection<Long> ids);

    @Modifying
    @Query(value = """
            insert into skills(name, normalized_name, category, description)
            values (:name, :key, :category, :description) on conflict do nothing
            """, nativeQuery = true)
    int insertManagedSkill(@Param("name") String name, @Param("key") String key,
                           @Param("category") String category, @Param("description") String description);

    @Modifying
    @Query(value = "INSERT INTO skills(name, normalized_name, category) VALUES (:name, :normalizedName, :category) ON CONFLICT DO NOTHING", nativeQuery = true)
    void insertIfAbsent(@Param("name") String name, @Param("normalizedName") String normalizedName, @Param("category") String category);
}
