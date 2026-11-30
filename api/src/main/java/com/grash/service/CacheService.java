package com.grash.service;

import com.grash.dto.SignedUrlEntry;
import com.grash.dto.UserCacheState;
import com.grash.model.File;
import com.grash.model.User;
import com.grash.repository.UserRepository;
import lombok.RequiredArgsConstructor;
import org.hibernate.Hibernate;
import org.springframework.cache.Cache;
import org.springframework.cache.CacheManager;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.time.Instant;
import java.util.Locale;
import java.util.Optional;
import java.util.function.Supplier;

@Service
@RequiredArgsConstructor
public class CacheService {
    private final CacheManager cacheManager;
    private final String USERS_CACHE = "users";
    private final UserRepository userRepository;

    private record CachedUser(User user, UserCacheState state) {}

    public void evictUserFromCache(String email) {
        Cache usersCache = cacheManager.getCache(USERS_CACHE);
        if (usersCache != null) {
            usersCache.evict(getCacheKey(email));
        }
    }

    public void putUserInCache(User user) {
        if (user != null) {
            Cache usersCache = cacheManager.getCache(USERS_CACHE);
            if (usersCache != null) {
                initializeUser(user);
                if (user.getEmail() != null) {
                    // Do not publish an entity from a transaction that may still roll back.
                    Runnable put = () -> usersCache.put(getCacheKey(user.getEmail()),
                            new CachedUser(user, UserCacheState.of(user)));
                    if (TransactionSynchronizationManager.isSynchronizationActive()) {
                        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                            @Override public void afterCommit() { put.run(); }
                        });
                    } else put.run();
                }
            }
        }
    }

    public void initializeUser(User user) {
        Hibernate.initialize(user.getRole());
        Hibernate.initialize(user.getAppStats());
        if (user.getRole() != null) {
            Hibernate.initialize(user.getRole().getCreatePermissions());
            Hibernate.initialize(user.getRole().getViewPermissions());
            Hibernate.initialize(user.getRole().getViewOtherPermissions());
            Hibernate.initialize(user.getRole().getDeleteOtherPermissions());
            Hibernate.initialize(user.getRole().getEditOtherPermissions());
        }
        if (user.getCompany().getSubscription() != null) {
            Hibernate.initialize(user.getCompany().getSubscription().getSubscriptionPlan().getFeatures());
        }
    }

    public Optional<User> getUserFromCache(String email) {
        Cache usersCache = cacheManager.getCache(USERS_CACHE);
        if (usersCache == null) return Optional.empty();
        String key = getCacheKey(email);
        CachedUser cached = usersCache.get(key, CachedUser.class);
        if (cached == null) return Optional.empty();
        // L1/L2 entity caches and local eviction alone cannot establish freshness across API instances.
        if (cached.state().equals(UserCacheState.of(cached.user()))
                && userRepository.findCacheState(cached.user().getId()).filter(cached.state()::equals).isPresent()) {
            return Optional.of(cached.user());
        }
        usersCache.evict(key);
        return Optional.empty();
    }

    public String getCachedOrGenerateSignedUrl(File file, long expirationMinutes, Supplier<String> urlSupplier) {
        String key = file.getPath() + ":" + expirationMinutes;
        Cache cache = cacheManager.getCache("signedUrls");

        if (cache != null) {
            SignedUrlEntry cached = cache.get(key, SignedUrlEntry.class);
            if (cached != null && !cached.isExpired()) {
                return cached.url();
            }
        }

        String freshUrl = urlSupplier.get();

        if (cache != null) {
            Instant expiresAt = Instant.now()
                    .plusSeconds(expirationMinutes * 60)
                    .minusSeconds(30);
            cache.put(key, new SignedUrlEntry(freshUrl, expiresAt));
        }

        return freshUrl;
    }

    private String getCacheKey(String email) {
        return email.trim().toLowerCase(Locale.ROOT);
    }

    public void evictCompanyUsersFromCache(Long companyId) {
        userRepository.findByCompany_Id(companyId).forEach(user -> evictUserFromCache(user.getEmail()));
    }
}
